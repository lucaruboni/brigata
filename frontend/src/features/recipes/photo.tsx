import { useState } from "react";
import { ImageIcon } from "lucide-react";
import type { Recipe } from "../../api/types";

/** URL della foto con il timbro di modifica: dopo una sostituzione il browser non usa la copia vecchia. */
export function photoSrc(
  r: Pick<Recipe, "photo_url" | "photo_updated_at">,
  thumb = false,
): string | null {
  if (!r.photo_url) return null;
  const params: string[] = [];
  // il server mette già `?v=<timestamp>`; se manca si usa la data di modifica
  if (!/[?&]v=/.test(r.photo_url) && r.photo_updated_at)
    params.push(`v=${encodeURIComponent(r.photo_updated_at)}`);
  if (thumb) params.push("size=thumb"); // miniatura da 320 px: l'elenco non scarica le foto grandi
  if (params.length === 0) return r.photo_url;
  return `${r.photo_url}${r.photo_url.includes("?") ? "&" : "?"}${params.join("&")}`;
}

/**
 * Foto della ricetta (stessa origine: i cookie di sessione bastano, nessun URL pubblico).
 * Senza foto, o se non si carica, mostra un riquadro neutro.
 */
export function RecipeImage({
  recipe,
  className = "",
  size,
  alt = "",
  eager,
  thumb,
}: {
  recipe: Pick<Recipe, "photo_url" | "photo_updated_at" | "name">;
  className?: string;
  /** Lato in pixel per una miniatura quadrata. */
  size?: number;
  alt?: string;
  eager?: boolean;
  /** Miniatura da 320 px (elenchi). */
  thumb?: boolean;
}) {
  const src = photoSrc(recipe, thumb);
  const [failed, setFailed] = useState<string | null>(null);
  const style = size ? { width: size, height: size } : undefined;
  if (!src || failed === src) {
    return (
      <span className={`rimg rimg-empty ${className}`} style={style} aria-hidden="true">
        <ImageIcon size={size && size < 64 ? 18 : 28} strokeWidth={1.6} />
      </span>
    );
  }
  return (
    <img
      className={`rimg ${className}`}
      style={style}
      src={src}
      alt={alt}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      onError={() => setFailed(src)}
    />
  );
}
