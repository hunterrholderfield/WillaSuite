import { Button, Dialog, Segmented } from "@willasuite/ui";
import { useEffect, useState } from "react";
import { systemPrint } from "../desktop";
import { openFiles, saveFile } from "../io/files";
import { parseRange } from "../model/range";
import { createId, type DigitalId, openId } from "../pdf/digitalId";
import { allCommands, keyLabel } from "../state/commands";
import { exportPages, guard, makeFile, type Output, sealAndSave } from "../state/files";
import { targets } from "../state/pages";
import { usePassword } from "../state/password";
import { edit, get, set, toast, useStore } from "../state/store";
import { openView, pagePicture } from "../view/sources";
import { Mascot } from "./mascot";
import { SignDialog } from "./SignDialog";

const close = () => set({ dialog: null });
const Field = ({
  label,
  value,
  set: put,
  type = "text",
  ...rest
}: { label: string; value: string; set(s: string): void; type?: string } & Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "onChange" | "value"
>) => (
  <label className="field">
    <span>{label}</span>
    <input type={type} value={value} onChange={(e) => put(e.target.value)} {...rest} />
  </label>
);

type Which = "all" | "these" | "range";
const usePageChoice = (start: Which) => {
  const pages = useStore((s) => s.doc.pages);
  const mine = targets();
  const [which, setWhich] = useState<Which>(start),
    [range, setRange] = useState(() => `1-${pages.length}`);
  const numbers = which === "range" ? parseRange(range, pages.length) : null;
  const ids =
    which === "all"
      ? pages.map((p) => p.id)
      : which === "these"
        ? mine
        : (numbers?.map((n) => pages[n - 1].id) ?? []);
  const ui = (
    <>
      <Segmented
        label="Pages"
        value={which}
        options={[
          { value: "all", label: "All" },
          { value: "these", label: mine.length > 1 ? `The ${mine.length} picked` : "This one" },
          { value: "range", label: "Some" },
        ]}
        onChange={setWhich}
      />
      {which === "range" && (
        <label className="field">
          <span>Which ones</span>
          <input
            type="text"
            value={range}
            placeholder="1-3, 5"
            aria-invalid={!numbers}
            onChange={(e) => setRange(e.target.value)}
          />
        </label>
      )}
    </>
  );
  return { ids, ui };
};
const KINDS: { value: Output; label: string; note: string }[] = [
  { value: "pdf", label: "PDF", note: "With comments and form fields that others can change." },
  {
    value: "flat",
    label: "PDF, fixed",
    note: "Comments and answers in forms become part of the page.",
  },
  {
    value: "png",
    label: "PNG pictures",
    note: "Sharp pictures. Several pages come in one ZIP file.",
  },
  {
    value: "jpg",
    label: "JPEG pictures",
    note: "Small pictures. Several pages come in one ZIP file.",
  },
  { value: "text", label: "Text", note: "Only the words, without any layout." },
];
const ExportDialog = () => {
  const { ids, ui } = usePageChoice(
    get().mode === "pages" && get().picked.length ? "these" : "all",
  );
  const [kind, setKind] = useState<Output>("pdf"),
    [dpi, setDpi] = useState("150");
  return (
    <Dialog
      open
      title="Export"
      onClose={close}
      footer={
        <Button
          variant="primary"
          disabled={!ids.length}
          onClick={() => {
            close();
            void exportPages(ids, kind, Number(dpi));
          }}
        >
          Export
        </Button>
      }
    >
      <div className="choices" role="radiogroup" aria-label="Kind of file">
        {KINDS.map((k) => (
          <label key={k.value}>
            <input
              type="radio"
              name="kind"
              checked={kind === k.value}
              onChange={() => setKind(k.value)}
            />
            <span>
              <b>{k.label}</b>
              <small>{k.note}</small>
            </span>
          </label>
        ))}
      </div>
      {ui}
      {(kind === "png" || kind === "jpg") && (
        <Segmented
          label="Sharpness"
          value={dpi}
          options={[
            { value: "96", label: "Screen" },
            { value: "150", label: "Good" },
            { value: "300", label: "Print" },
          ]}
          onChange={setDpi}
        />
      )}
    </Dialog>
  );
};

const PrintDialog = () => {
  const { ids, ui } = usePageChoice("all");
  const go = async () => {
    close();
    const urls: string[] = [];
    const box = document.createElement("div");
    box.className = "print-pages";
    await guard("Getting ready to print…", async () => {
      const { doc } = get(),
        all = ids.length === doc.pages.length;
      const { bytes } = await makeFile(doc, { only: all ? undefined : new Set(ids) });
      const view = await openView(bytes, doc.lock || undefined).promise;
      try {
        for (let i = 1; i <= view.numPages; i++) {
          set({ busy: `Getting page ${i} of ${view.numPages} ready…` });
          const shot = await pagePicture(await view.getPage(i), 200, "image/jpeg");
          const url = URL.createObjectURL(new Blob([shot as BlobPart], { type: "image/jpeg" }));
          urls.push(url);
          const img = new Image();
          img.src = url;
          await img.decode();
          const page = document.createElement("div");
          page.append(img);
          box.append(page);
        }
      } finally {
        void view.loadingTask.destroy();
      }
      document.body.append(box);
      await systemPrint();
    });
    // Some systems read the pages only after the dialog has closed.
    setTimeout(() => {
      box.remove();
      for (const u of urls) URL.revokeObjectURL(u);
    }, 120_000);
  };
  useEffect(() => {
    for (const old of document.querySelectorAll(".print-pages")) old.remove();
  }, []);
  return (
    <Dialog
      open
      title="Print"
      onClose={close}
      footer={
        <Button variant="primary" disabled={!ids.length} onClick={() => void go()}>
          Print…
        </Button>
      }
    >
      {ui}
      <p className="soft">
        Pages are scaled to fit the paper. You choose the printer and the paper next.
      </p>
    </Dialog>
  );
};

const DetailsDialog = () => {
  const [info, setInfo] = useState(() => get().doc.info);
  const pages = useStore((s) => s.doc.pages.length);
  const put = (k: keyof typeof info) => (v: string) => setInfo({ ...info, [k]: v });
  return (
    <Dialog
      open
      title="Document details"
      onClose={close}
      footer={
        <Button
          variant="primary"
          onClick={() => {
            const old = get().doc.info;
            if ((Object.keys(info) as (keyof typeof info)[]).some((k) => info[k] !== old[k]))
              edit((d) => ({ ...d, info }));
            close();
          }}
        >
          Done
        </Button>
      }
    >
      <Field label="Title" value={info.title} set={put("title")} />
      <Field label="Author" value={info.author} set={put("author")} />
      <Field label="Subject" value={info.subject} set={put("subject")} />
      <Field label="Keywords" value={info.keywords} set={put("keywords")} />
      <p className="soft">
        {pages === 1 ? "1 page." : `${pages} pages.`} Anyone who gets the file can read these
        details.
      </p>
    </Dialog>
  );
};

const LockDialog = () => {
  const now = useStore((s) => s.doc.lock);
  const [a, setA] = useState(""),
    [b, setB] = useState("");
  const put = (lock: string) => {
    edit((d) => ({ ...d, lock }));
    close();
    toast(
      lock
        ? "The password is set. It starts to count when you save."
        : "The saved file will open without a password.",
    );
  };
  return (
    <Dialog
      open
      title="Password"
      onClose={close}
      footer={
        <>
          {now && <Button onClick={() => put("")}>Remove password</Button>}
          <Button variant="primary" disabled={!a || a !== b} onClick={() => put(a)}>
            {now ? "Change password" : "Set password"}
          </Button>
        </>
      }
    >
      <p>
        {now
          ? "This document asks for a password."
          : "People will need this password to open the saved file."}
      </p>
      <Field
        label="New password"
        type="password"
        autoComplete="new-password"
        value={a}
        set={setA}
      />
      <Field
        label="Again"
        type="password"
        autoComplete="new-password"
        value={b}
        set={setB}
        aria-invalid={!!b && a !== b}
      />
      <p className="soft">
        Keep it somewhere safe. Without it nobody can open the file, and WillaPDF cannot bring it
        back.
      </p>
    </Dialog>
  );
};
const AskPassword = () => {
  const q = usePassword((s) => s.question);
  const [text, setText] = useState("");
  useEffect(() => setText(""), [q]);
  if (!q) return null;
  return (
    <Dialog
      open
      title="Password needed"
      onClose={() => q.answer(null)}
      footer={
        <Button variant="primary" type="submit" form="ask-password">
          Open
        </Button>
      }
    >
      <form
        id="ask-password"
        onSubmit={(e) => {
          e.preventDefault();
          q.answer(text);
        }}
      >
        <p>{q.wrong ? "That password was not right. Try again." : `"${q.name}" is protected.`}</p>
        <Field
          label="Password"
          type="password"
          autoFocus
          autoComplete="off"
          value={text}
          set={setText}
        />
      </form>
    </Dialog>
  );
};

/** The ID stays open until the window closes, so that several files can be signed in a row. */
let current: DigitalId | null = null;
const P12 = { name: "Digital IDs", extensions: ["p12", "pfx"] };
const SealDialog = () => {
  const [id, setId] = useState(current),
    [step, setStep] = useState<"start" | "new" | "open">("start"),
    [file, setFile] = useState<Uint8Array | null>(null),
    [password, setPassword] = useState(""),
    [again, setAgain] = useState(""),
    [problem, setProblem] = useState(""),
    [who, setWho] = useState({ name: get().prefs.author, email: "", organization: "" }),
    [why, setWhy] = useState({ reason: "", location: "" }),
    [working, setWorking] = useState(false);
  const locked = useStore((s) => !!s.doc.lock);
  const take = (x: DigitalId) => {
    current = x;
    setId(x);
    setPassword("");
    setAgain("");
    setProblem("");
  };
  const attempt = async (fn: () => Promise<unknown>) => {
    setWorking(true);
    setProblem("");
    await fn().catch((e) => setProblem(e instanceof Error ? e.message : String(e)));
    setWorking(false);
  };
  const open = () => attempt(async () => file && take(openId(file, password)));
  const make = () =>
    attempt(async () => {
      const bytes = await createId(who, password);
      const saved = await saveFile(`${who.name} ID.p12`, bytes, P12);
      if (saved) take(openId(bytes, password));
    });
  if (locked)
    return (
      <Dialog open title="Sign with a digital ID" onClose={close}>
        <p>
          This document has a password. Files with a password cannot be signed here, so remove the
          password first.
        </p>
      </Dialog>
    );
  if (id) {
    const old = id.validTo < Date.now();
    return (
      <Dialog
        open
        title="Sign with a digital ID"
        onClose={close}
        footer={
          <Button
            variant="primary"
            disabled={old}
            onClick={() => {
              close();
              void sealAndSave(id, why);
            }}
          >
            Sign and save…
          </Button>
        }
      >
        <div className="id-card">
          <b>{id.name}</b>
          <span>{[id.organization, id.email].filter(Boolean).join(", ")}</span>
          <small>
            {id.issuer === id.name ? "Made by its owner" : `Confirmed by ${id.issuer}`},{" "}
            {old ? "ran out on" : "good until"}{" "}
            {new Date(id.validTo).toLocaleDateString(undefined, { dateStyle: "medium" })}
          </small>
          <Button
            variant="plain"
            onClick={() => {
              current = null;
              setId(null);
              setStep("start");
            }}
          >
            Use another
          </Button>
        </div>
        <Field
          label="Reason (optional)"
          placeholder="I agree to this"
          value={why.reason}
          set={(reason) => setWhy({ ...why, reason })}
        />
        <Field
          label="Place (optional)"
          value={why.location}
          set={(location) => setWhy({ ...why, location })}
        />
        <p className="soft">
          The signature covers the whole file, so any later change shows. To have your signature
          visible on a page too, place it before you sign.
        </p>
      </Dialog>
    );
  }
  return (
    <Dialog
      open
      title="Sign with a digital ID"
      onClose={close}
      footer={
        step === "start" ? undefined : (
          <>
            <Button onClick={() => setStep("start")}>Back</Button>
            {step === "new" ? (
              <Button
                variant="primary"
                disabled={working || !who.name.trim() || password.length < 6 || password !== again}
                onClick={() => void make()}
              >
                {working ? "Making it…" : "Make and save ID…"}
              </Button>
            ) : (
              <Button variant="primary" disabled={working} onClick={() => void open()}>
                Open ID
              </Button>
            )}
          </>
        )
      }
    >
      {step === "start" && (
        <>
          <p>
            A digital ID proves that a file was not changed after you signed it. It is a small file
            with a password that only you know.
          </p>
          <div className="big-choices">
            <button
              type="button"
              onClick={async () => {
                const [f] = await openFiles(P12, false);
                if (!f) return;
                setFile(f.bytes);
                setStep("open");
              }}
            >
              <b>I have one</b>
              <small>Open a .p12 or .pfx file</small>
            </button>
            <button type="button" onClick={() => setStep("new")}>
              <b>Make a new one</b>
              <small>Free, and done on this computer</small>
            </button>
          </div>
        </>
      )}
      {step === "open" && (
        <Field
          label="Password of this ID"
          type="password"
          autoComplete="off"
          value={password}
          set={setPassword}
          onKeyDown={(e) => e.key === "Enter" && void open()}
        />
      )}
      {step === "new" && (
        <>
          <Field label="Name" value={who.name} set={(name) => setWho({ ...who, name })} />
          <Field
            label="Email (optional)"
            value={who.email}
            set={(email) => setWho({ ...who, email })}
          />
          <Field
            label="Company (optional)"
            value={who.organization}
            set={(organization) => setWho({ ...who, organization })}
          />
          <Field
            label="Password, 6 letters or more"
            type="password"
            autoComplete="new-password"
            value={password}
            set={setPassword}
          />
          <Field
            label="Again"
            type="password"
            autoComplete="new-password"
            value={again}
            set={setAgain}
            aria-invalid={!!again && again !== password}
          />
          <p className="soft">
            What you enter goes into every file you sign. Nobody else confirms an ID made here, so
            other PDF apps say that they do not know the signer until the reader chooses to trust
            it.
          </p>
        </>
      )}
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </Dialog>
  );
};

const Shortcuts = () => (
  <Dialog open title="Keyboard shortcuts" onClose={close}>
    <dl className="shortcuts">
      {allCommands
        .filter((c) => c.key)
        .map((c) => (
          <div key={c.id}>
            <dt>{c.label}</dt>
            <dd>
              <kbd>{keyLabel(c.key ?? "")}</kbd>
            </dd>
          </div>
        ))}
    </dl>
  </Dialog>
);
const About = () => (
  <Dialog open title="About WillaPDF" onClose={close}>
    <div className="about">
      <Mascot size={150} animated />
      <p>
        Read, edit and sign PDFs. Part of WillaSuite, free and open source. Your files stay on this
        computer.
      </p>
      <p className="soft">
        Made by ANOMALIZING LLC. Built with pdf.js, pdf-lib, Forge, fontkit and the Liberation
        fonts. Handwriting by Caveat, Dancing Script, Sacramento and Mr Dafoe.
      </p>
    </div>
  </Dialog>
);
export const Dialogs = () => {
  const d = useStore((s) => s.dialog);
  return (
    <>
      {(d === "signature" || d === "initials") && <SignDialog key={d} which={d} />}
      {d === "seal" && <SealDialog />}
      {d === "export" && <ExportDialog />}
      {d === "print" && <PrintDialog />}
      {d === "details" && <DetailsDialog />}
      {d === "password" && <LockDialog />}
      {d === "shortcuts" && <Shortcuts />}
      {d === "about" && <About />}
      <AskPassword />
    </>
  );
};
