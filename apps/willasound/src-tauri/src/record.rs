//! Recording from the computer's inputs.
//!
//! Web views do not all allow the microphone, so the sound comes from here. The system calls us
//! with samples on its own urgent thread, which must never wait: it only drops them in a ring. A
//! second thread empties the ring and passes the samples on to the interface.

use std::{
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc::{self, Receiver, RecvTimeoutError, Sender},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use cpal::{
    traits::{DeviceTrait, HostTrait, StreamTrait},
    Device, Error, ErrorKind, FromSample, Host, SampleFormat, SizedSample, Stream, StreamConfig,
};
use rtrb::{Consumer, Producer, RingBuffer};
use serde::Serialize;
use tauri::{
    ipc::{Channel, InvokeResponseBody},
    State,
};

/// How often samples go to the interface.
const EVERY: Duration = Duration::from_millis(50);
/// An input that sends nothing for this long is gone, even if the system did not say so.
const PATIENCE: Duration = Duration::from_secs(6);
/// Seconds of sound that fit in the ring.
const ROOM: usize = 4;

const NO_DEVICE: &str = "No input device was found. Connect a microphone, then try again.";
const LOST: &str = "The input device was disconnected. What was recorded until then is kept.";
#[cfg(target_os = "windows")]
const REFUSED: &str = "WillaSound is not allowed to use the microphone. In Windows Settings, open Privacy & security, then Microphone, and turn on access for desktop apps.";
#[cfg(target_os = "macos")]
const REFUSED: &str = "WillaSound is not allowed to use the microphone. In System Settings, open Privacy & Security, then Microphone, turn on WillaSound and start it again.";
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
const REFUSED: &str = "WillaSound is not allowed to use the input device. Your user account may need to be in the audio group.";

#[derive(Default)]
pub struct Recorder(Mutex<Option<Running>>);

struct Running {
    signals: Sender<Signal>,
    thread: JoinHandle<()>,
}

enum Signal {
    Stop,
    Failed(String),
}

impl Recorder {
    /// Ends the recording, if there is one, after its last samples were passed on.
    pub fn stop(&self) {
        let running = self.0.lock().unwrap().take();
        if let Some(Running { signals, thread }) = running {
            // The thread may have ended by itself when the device went away.
            let _ = signals.send(Signal::Stop);
            let _ = thread.join();
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Input {
    id: String,
    name: String,
    channels: u16,
    is_default: bool,
}

#[derive(Clone, Copy, Serialize)]
pub struct Started {
    rate: u32,
    channels: u16,
}

/// Everything but samples, which are sent as plain bytes.
#[derive(Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Note {
    Failed { message: String },
    End,
}

fn explain(error: &Error) -> String {
    // Windows says "access denied" with a code that cpal does not translate.
    let denied = error.message().is_some_and(|m| m.contains("-2147024891"));
    match error.kind() {
        _ if denied => REFUSED.into(),
        ErrorKind::PermissionDenied => REFUSED.into(),
        ErrorKind::DeviceNotAvailable | ErrorKind::HostUnavailable => NO_DEVICE.into(),
        ErrorKind::DeviceBusy => {
            "Another app is using the input device. Close it, then try again.".into()
        }
        _ => {
            format!("The input device could not be used. Choose another one in Settings. ({error})")
        }
    }
}

#[tauri::command(async)]
pub fn list_inputs() -> Result<Vec<Input>, String> {
    let host = cpal::default_host();
    let default = host.default_input_device();
    let default_id = default.as_ref().and_then(|d| d.id().ok());
    let devices = host.input_devices().map_err(|e| explain(&e))?;
    let others = devices.filter(|d| d.id().ok() != default_id && is_useful(d));
    let list = default.into_iter().chain(others).filter_map(|device| {
        let id = device.id().ok()?;
        let channels = device.default_input_config().map(|c| c.channels());
        let is_default = Some(&id) == default_id.as_ref();
        // Linux always claims to have a default, even without any sound hardware.
        if cfg!(target_os = "linux") && is_default && channels.is_err() {
            return None;
        }
        Some(Input {
            id: id.to_string(),
            name: device.description().ok()?.name().to_string(),
            channels: channels.unwrap_or(2),
            is_default,
        })
    });
    Ok(list.collect())
}

/// Linux lists every device many times over, once for each way to open it. One of them is enough:
/// the one that converts whatever the hardware does not support, by card number.
fn is_useful(device: &Device) -> bool {
    !cfg!(target_os = "linux")
        || device.id().is_ok_and(|id| {
            id.id()
                .strip_prefix("plughw:CARD=")
                .is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_digit()))
        })
}

fn find(host: &Host, wanted: Option<&str>) -> Result<Device, String> {
    let default = host.default_input_device();
    let Some(wanted) = wanted else {
        return default.ok_or_else(|| NO_DEVICE.into());
    };
    if let Some(device) = default.filter(|d| d.id().is_ok_and(|id| id.to_string() == wanted)) {
        return Ok(device);
    }
    wanted
        .parse()
        .ok()
        .and_then(|id| host.device_by_id(&id))
        .ok_or_else(|| "The chosen input device is not connected. Connect it, or choose another one in Settings.".into())
}

#[tauri::command(async)]
pub fn start_recording(
    recorder: State<Recorder>,
    device: Option<String>,
    audio: Channel<InvokeResponseBody>,
) -> Result<Started, String> {
    recorder.stop();
    allowed()?;
    let (signals, inbox) = mpsc::channel();
    let (ready, answer) = mpsc::channel();
    let failures = signals.clone();
    // Not every system lets a stream move between threads, so one thread keeps it all along.
    let thread = thread::spawn(move || {
        let opened = open(device.as_deref(), failures);
        let (stream, started, samples, lost) = match opened {
            Ok(opened) => opened,
            Err(message) => return drop(ready.send(Err(message))),
        };
        let _ = ready.send(Ok(started));
        pass_on(samples, &lost, &inbox, PATIENCE, |body| {
            audio.send(body).is_ok()
        });
        drop(stream);
    });
    let started = answer
        .recv()
        .unwrap_or_else(|_| Err("Recording could not start. Try again.".into()))?;
    let before = recorder
        .0
        .lock()
        .unwrap()
        .replace(Running { signals, thread });
    // Two calls at the same moment: the later one wins.
    if let Some(Running { signals, .. }) = before {
        let _ = signals.send(Signal::Stop);
    }
    Ok(started)
}

#[tauri::command(async)]
pub fn stop_recording(recorder: State<Recorder>) {
    recorder.stop();
}

type Opened = (Stream, Started, Consumer<f32>, Arc<AtomicUsize>);

fn open(device: Option<&str>, failures: Sender<Signal>) -> Result<Opened, String> {
    let device = find(&cpal::default_host(), device)?;
    let supported = device.default_input_config().map_err(|e| explain(&e))?;
    let config: StreamConfig = supported.into();
    let started = Started {
        rate: config.sample_rate,
        channels: config.channels,
    };
    let (ring, samples) =
        RingBuffer::new(started.rate as usize * usize::from(started.channels) * ROOM);
    let lost = Arc::new(AtomicUsize::new(0));
    let sink = Sink {
        ring,
        lost: lost.clone(),
    };
    let stream = build(&device, config, supported.sample_format(), sink, failures)
        .and_then(|stream| stream.play().map(|()| stream))
        .map_err(|e| explain(&e))?;
    Ok((stream, started, samples, lost))
}

fn build(
    device: &Device,
    config: StreamConfig,
    format: SampleFormat,
    sink: Sink,
    failures: Sender<Signal>,
) -> Result<Stream, Error> {
    macro_rules! by_format {
        ($($name:ident => $sample:ty),* $(,)?) => {
            match format {
                $(SampleFormat::$name => build_as::<$sample>(device, config, sink, failures),)*
                _ => Err(ErrorKind::UnsupportedConfig.into()),
            }
        };
    }
    by_format! {
        I8 => i8, I16 => i16, I24 => cpal::I24, I32 => i32, I64 => i64,
        U8 => u8, U16 => u16, U24 => cpal::U24, U32 => u32, U64 => u64,
        F32 => f32, F64 => f64,
    }
}

fn build_as<T: SizedSample + Send + 'static>(
    device: &Device,
    config: StreamConfig,
    mut sink: Sink,
    failures: Sender<Signal>,
) -> Result<Stream, Error>
where
    f32: FromSample<T>,
{
    device.build_input_stream(
        config,
        move |data: &[T], _: &_| sink.take(data),
        move |error: Error| {
            let message = match error.kind() {
                ErrorKind::DeviceNotAvailable
                | ErrorKind::StreamInvalidated
                | ErrorKind::HostUnavailable => LOST.into(),
                ErrorKind::PermissionDenied => REFUSED.into(),
                // Hiccups that the stream survives. If it does not, no more samples come,
                // which is noticed as well.
                _ => return,
            };
            let _ = failures.send(Signal::Failed(message));
        },
        None,
    )
}

/// Where the system leaves its samples.
struct Sink {
    ring: Producer<f32>,
    lost: Arc<AtomicUsize>,
}

impl Sink {
    /// Runs on the system's audio thread: no waiting and no memory allocation here.
    fn take<T: SizedSample>(&mut self, data: &[T])
    where
        f32: FromSample<T>,
    {
        match self.ring.write_chunk_uninit(data.len()) {
            Ok(room) => {
                room.fill_from_iter(data.iter().map(|&s| f32::from_sample_(s)));
            }
            Err(_) => {
                self.lost.fetch_add(data.len(), Ordering::Relaxed);
            }
        }
    }
}

/// Passes samples on until told to stop or until something breaks, and says why it ended.
fn pass_on(
    mut samples: Consumer<f32>,
    lost: &AtomicUsize,
    inbox: &Receiver<Signal>,
    patience: Duration,
    send: impl Fn(InvokeResponseBody) -> bool,
) {
    let note = |note: Note| {
        let text = serde_json::to_string(&note).unwrap_or_default();
        send(InvokeResponseBody::Json(text))
    };
    let mut heard = Instant::now();
    loop {
        let signal = inbox.recv_timeout(EVERY);
        let ready = samples.slots();
        // Samples that did not fit become silence, so that the rest stays in time.
        let missing = lost.swap(0, Ordering::Relaxed);
        if ready + missing > 0 {
            heard = Instant::now();
            let mut bytes = Vec::with_capacity((ready + missing) * 4);
            if let Ok(chunk) = samples.read_chunk(ready) {
                bytes.extend(chunk.into_iter().flat_map(f32::to_le_bytes));
            }
            bytes.resize(bytes.len() + missing * 4, 0);
            // Nobody is listening any more, for example because the window was closed.
            if !send(InvokeResponseBody::Raw(bytes)) {
                return;
            }
        }
        let message = match signal {
            Err(RecvTimeoutError::Timeout) if heard.elapsed() < patience => continue,
            Err(RecvTimeoutError::Timeout) => {
                "The input device stopped sending sound. Check that it is connected, then try again."
                    .into()
            }
            Ok(Signal::Failed(message)) => message,
            Ok(Signal::Stop) | Err(RecvTimeoutError::Disconnected) => break,
        };
        note(Note::Failed { message });
        break;
    }
    note(Note::End);
}

/// macOS hands out silence instead of an error when the microphone is not allowed, so ask first.
#[cfg(target_os = "macos")]
fn allowed() -> Result<(), String> {
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_av_foundation::{AVAuthorizationStatus, AVCaptureDevice, AVMediaTypeAudio};

    // SAFETY: a constant of the system, there since macOS 10.7.
    let Some(audio) = (unsafe { AVMediaTypeAudio }) else {
        return Ok(());
    };
    // SAFETY: sound is one of the two media types that this accepts.
    match unsafe { AVCaptureDevice::authorizationStatusForMediaType(audio) } {
        AVAuthorizationStatus::Authorized => Ok(()),
        AVAuthorizationStatus::NotDetermined => {
            let (tell, answer) = mpsc::channel();
            let done = RcBlock::new(move |yes: Bool| {
                let _ = tell.send(yes.as_bool());
            });
            // SAFETY: as above. The system keeps its own copy of the block.
            unsafe { AVCaptureDevice::requestAccessForMediaType_completionHandler(audio, &done) };
            match answer.recv_timeout(Duration::from_secs(120)) {
                Ok(true) => Ok(()),
                _ => Err(REFUSED.into()),
            }
        }
        _ => Err(REFUSED.into()),
    }
}
#[cfg(not(target_os = "macos"))]
fn allowed() -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sink(room: usize) -> (Sink, Consumer<f32>, Arc<AtomicUsize>) {
        let (ring, samples) = RingBuffer::new(room);
        let lost = Arc::new(AtomicUsize::new(0));
        let sink = Sink {
            ring,
            lost: lost.clone(),
        };
        (sink, samples, lost)
    }

    /// Runs `pass_on` to its end and returns the samples and the notes.
    fn collect(
        samples: Consumer<f32>,
        lost: &AtomicUsize,
        inbox: &Receiver<Signal>,
        patience: Duration,
    ) -> (Vec<f32>, Vec<String>) {
        let out = Mutex::new((Vec::new(), Vec::new()));
        pass_on(samples, lost, inbox, patience, |body| {
            let mut out = out.lock().unwrap();
            match body {
                InvokeResponseBody::Raw(bytes) => out
                    .0
                    .extend(bytes.as_chunks().0.iter().map(|&b| f32::from_le_bytes(b))),
                InvokeResponseBody::Json(text) => out.1.push(text),
            }
            true
        });
        out.into_inner().unwrap()
    }

    #[test]
    fn every_format_becomes_full_scale_floats() {
        let (mut sink, mut samples, _) = sink(100);
        sink.take(&[i16::MIN, 0, 16384]);
        sink.take(&[0u8, 128, 192]);
        sink.take(&[
            cpal::I24::new(-8_388_608).unwrap(),
            cpal::I24::new(4_194_304).unwrap(),
        ]);
        sink.take(&[i32::MIN, 1 << 30]);
        sink.take(&[-1.0f64, 0.5]);
        let got: Vec<f32> = std::iter::from_fn(|| samples.pop().ok()).collect();
        assert_eq!(
            got,
            [-1.0, 0.0, 0.5, -1.0, 0.0, 0.5, -1.0, 0.5, -1.0, 0.5, -1.0, 0.5]
        );
    }

    #[test]
    fn keeps_every_sample_up_to_the_stop() {
        let (mut sink, samples, lost) = sink(1 << 15);
        let (signals, inbox) = mpsc::channel();
        let source = thread::spawn(move || {
            for block in 0..60u32 {
                let data: Vec<f32> = (0..256).map(|i| (block * 256 + i) as f32).collect();
                sink.take(&data);
                thread::sleep(Duration::from_millis(3));
            }
            signals.send(Signal::Stop).unwrap();
        });
        let (got, notes) = collect(samples, &lost, &inbox, PATIENCE);
        source.join().unwrap();
        assert_eq!(got.len(), 60 * 256);
        assert!(got.iter().enumerate().all(|(i, &v)| v == i as f32));
        assert_eq!(notes, [r#"{"type":"end"}"#]);
    }

    #[test]
    fn overflow_becomes_silence_of_the_same_length() {
        let (mut sink, samples, lost) = sink(4);
        sink.take(&[0.5f32; 4]);
        sink.take(&[0.7f32; 6]);
        let (signals, inbox) = mpsc::channel();
        signals.send(Signal::Stop).unwrap();
        let (got, _) = collect(samples, &lost, &inbox, PATIENCE);
        assert_eq!(got, [0.5, 0.5, 0.5, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    }

    #[test]
    fn a_lost_or_silent_device_is_reported_after_its_last_samples() {
        let (mut first, samples, lost) = sink(10);
        first.take(&[0.25f32; 3]);
        let (signals, inbox) = mpsc::channel();
        signals.send(Signal::Failed(LOST.into())).unwrap();
        let (got, notes) = collect(samples, &lost, &inbox, PATIENCE);
        assert_eq!(got.len(), 3);
        assert!(notes[0].contains("disconnected"));
        assert_eq!(notes[1], r#"{"type":"end"}"#);

        let (_quiet, samples, lost) = sink(10);
        let (_signals, inbox) = mpsc::channel();
        let (_, notes) = collect(samples, &lost, &inbox, Duration::from_millis(120));
        assert!(notes[0].contains("stopped sending sound"));
    }

    #[test]
    fn errors_say_what_to_do() {
        let windows = Error::with_message(
            ErrorKind::BackendError,
            "Access is denied. (os error -2147024891)",
        );
        assert_eq!(explain(&windows), REFUSED);
        assert_eq!(explain(&ErrorKind::PermissionDenied.into()), REFUSED);
        assert_eq!(explain(&ErrorKind::DeviceNotAvailable.into()), NO_DEVICE);
    }
}
