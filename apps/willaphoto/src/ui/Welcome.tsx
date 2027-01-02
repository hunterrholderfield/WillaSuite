import { Willa } from "@willasuite/mascot";
import { Button } from "@willasuite/ui";
import { host } from "../host";
import { ask, attempt } from "../state/actions";

export function Welcome() {
  return (
    <main className="welcome">
      <Willa variant="willaphoto" size={260} animated badge />
      <h2>Where are your photos?</h2>
      <p>
        Add a folder and WillaPhoto shows everything in it. Your photos stay where they are, and the
        files themselves are never changed.
      </p>
      <div className="row-buttons">
        <Button variant="primary" onClick={() => void attempt(host.addFolder)}>
          Add a folder
        </Button>
        <Button disabled={!host.desktop} onClick={() => ask({ kind: "copyIn" })}>
          Copy from a camera or card
        </Button>
      </div>
      <p className="hint">You can also drop photos and folders on this window.</p>
    </main>
  );
}
