import { useEffect, useState } from "react";
import { api, type RepColor, type StudySummary } from "../lib/api";
import { Alert, Button, ConfirmDialog, Field, Input, Modal, Segmented, Textarea } from "./ui";

export function StudyDetailsModal({
  study,
  open,
  onClose,
  onSaved,
  folders,
}: {
  study: StudySummary | null;
  open: boolean;
  onClose: () => void;
  onSaved: (s: StudySummary) => void;
  folders: string[];
}) {
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState<RepColor>("white");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (open && study) {
      setName(study.name);
      setFolder(study.folder);
      setDescription(study.description);
      setColor(study.color);
      setErr("");
    }
  }, [open, study]);

  const save = async () => {
    if (!study) return;
    if (!name.trim()) return setErr("The study needs a name.");
    setBusy(true);
    setErr("");
    try {
      const r = await api.patch<{ study: StudySummary }>(`/api/studies/${study.id}`, { name, folder, description, color });
      onSaved(r.study);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Study details"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save} loading={busy}>
            Save changes
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {err && <Alert>{err}</Alert>}
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus />
        </Field>
        <Field label="Folder" hint="Group related studies, e.g. “White repertoire”. Leave empty for none.">
          <Input value={folder} onChange={(e) => setFolder(e.target.value)} maxLength={60} list="folder-options" placeholder="No folder" />
          <datalist id="folder-options">
            {folders.map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
        </Field>
        <Field label="Repertoire side" hint="The side you play by default when training.">
          <Segmented<RepColor>
            value={color}
            onChange={setColor}
            className="w-full"
            options={[
              { value: "white", label: "White" },
              { value: "black", label: "Black" },
              { value: "both", label: "Both" },
            ]}
          />
        </Field>
        <Field label="Notes">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={1000} className="font-sans" placeholder="Optional notes about this study" />
        </Field>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

export function DeleteStudyDialog({ study, open, onClose, onDeleted }: { study: StudySummary | null; open: boolean; onClose: () => void; onDeleted: () => void }) {
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      danger
      title="Delete study?"
      confirmLabel="Delete permanently"
      body={
        <p>
          <strong className="text-mist-100">{study?.name}</strong> and all of its training progress will be permanently deleted. This can't be undone.
        </p>
      }
      onConfirm={async () => {
        if (!study) return;
        await api.del(`/api/studies/${study.id}`);
        onDeleted();
      }}
    />
  );
}
