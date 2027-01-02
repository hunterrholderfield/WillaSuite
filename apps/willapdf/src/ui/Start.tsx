import { Button } from "@willasuite/ui";
import { useState } from "react";
import { command, run } from "../state/commands";
import { dropFiles } from "../state/files";
import { Mascot } from "./mascot";

export const Start = () => {
  const [over, setOver] = useState(false);
  return (
    <main
      className={`start${over ? " over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void dropFiles([...e.dataTransfer.files]);
      }}
    >
      <Mascot size={210} animated />
      <h1>Open a PDF to read, edit or sign it</h1>
      <p>Drop a PDF here, or several PDFs and pictures to make one document of them.</p>
      <div className="row">
        <Button variant="primary" onClick={() => run(command("open"))}>
          Open a PDF
        </Button>
        <Button onClick={() => run(command("combine"))}>Combine files</Button>
        <Button onClick={() => run(command("blank"))}>Blank document</Button>
      </div>
    </main>
  );
};
