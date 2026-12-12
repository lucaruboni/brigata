import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Camera, ImagePlus, Trash2 } from "lucide-react";
import { errorMessage } from "../../api/client";
import { recipes } from "../../api/resources";
import type { Recipe } from "../../api/types";
import { ConfirmDialog } from "../../components/Dialog";
import { Banner, Button } from "../../components/ui";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useSave } from "../../hooks/save";
import { RecipeImage } from "./photo";

const MAX_BYTES = 10 * 1024 * 1024;
const TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Foto della ricetta: carica, sostituisci, rimuovi. Si salva subito (non fa parte delle versioni). */
export function RecipePhoto({
  sid,
  recipe,
  canWrite,
  onChanged,
}: {
  sid: number;
  recipe: Recipe;
  canWrite: boolean;
  onChanged: (r: Recipe) => void;
}) {
  const qc = useQueryClient();
  const { save } = useSave();
  const coarse = useMediaQuery("(pointer: coarse)");
  const pickRef = useRef<HTMLInputElement>(null);
  const camRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const has = !!recipe.photo_url;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["s", sid, "recipes"] });
  };

  const upload = async (file: File) => {
    setError(null);
    if (file.type && !TYPES.includes(file.type) && !file.type.startsWith("image/")) {
      setError("Scegli un'immagine JPEG, PNG o WebP.");
      return;
    }
    if (file.size > MAX_BYTES) {
      setError("La foto è troppo grande: il massimo è 10 MB.");
      return;
    }
    setBusy("upload");
    setProgress(0);
    const r = await save(() => recipes.uploadPhoto(sid, recipe.id, file, setProgress));
    setBusy(null);
    setProgress(null);
    if (r.ok) {
      refresh();
      onChanged(r.data);
    } else setError(errorMessage(r.error));
  };

  const remove = async () => {
    setBusy("remove");
    setError(null);
    const r = await save(() => recipes.removePhoto(sid, recipe.id));
    setBusy(null);
    setConfirming(false);
    if (r.ok) {
      refresh();
      onChanged({ ...recipe, photo_url: null, photo_updated_at: null });
    } else setError(errorMessage(r.error));
  };

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = ""; // la stessa foto si può riscegliere
    if (f) void upload(f);
  };

  return (
    <section className="rp" aria-label="Foto della ricetta">
      <RecipeImage
        recipe={recipe}
        className="rp-img"
        eager
        alt={has ? `Foto di ${recipe.name}` : ""}
      />
      <div className="rp-side">
        <p className="rp-title">Foto</p>
        {!has && <p className="rp-sub">Nessuna foto.</p>}
        {canWrite && (
          <div className="rp-actions">
            <Button
              size="sm"
              icon={ImagePlus}
              busy={busy === "upload"}
              disabled={busy !== null}
              onClick={() => pickRef.current?.click()}
            >
              {has ? "Sostituisci foto" : "Carica foto"}
            </Button>
            {coarse && (
              <Button
                size="sm"
                icon={Camera}
                disabled={busy !== null}
                onClick={() => camRef.current?.click()}
              >
                Scatta foto
              </Button>
            )}
            {has && (
              <Button
                size="sm"
                variant="ghost"
                icon={Trash2}
                disabled={busy !== null}
                onClick={() => setConfirming(true)}
              >
                Rimuovi foto
              </Button>
            )}
          </div>
        )}
        {progress !== null && (
          <div className="rp-progress" role="status">
            <progress max={1} value={progress} aria-label="Caricamento della foto" />
            <span>
              {progress >= 1 ? "Elaborazione…" : `Caricamento ${Math.round(progress * 100)}%`}
            </span>
          </div>
        )}
        {error && (
          <Banner tone="err" role="alert">
            {error}
          </Banner>
        )}
      </div>
      <input
        ref={pickRef}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-label="File della foto"
        onChange={onFile}
      />
      <input
        ref={camRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-label="Foto dalla fotocamera"
        onChange={onFile}
      />
      {confirming && (
        <ConfirmDialog
          title="Rimuovere la foto?"
          confirmLabel="Rimuovi"
          danger
          busy={busy === "remove"}
          onConfirm={() => void remove()}
          onClose={() => setConfirming(false)}
        >
          <p>La foto di «{recipe.name}» verrà eliminata. La ricetta resta com'è.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
