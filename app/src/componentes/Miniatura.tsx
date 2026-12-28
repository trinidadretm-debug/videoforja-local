import { useArchivo } from "../servicio/estado";
import type { Clip } from "../servicio/tipos";

/** Imagen decorativa del clip; un hueco del mismo tamaño si aún no existe. */
export function Miniatura({ clip, className = "h-[45px] w-20" }: { clip?: Clip; className?: string }) {
  const { url } = useArchivo(clip?.resultado ? `/clips/${clip.id}/miniatura` : null, clip?.resultado?.archivo);
  return (
    <span className={`block shrink-0 overflow-hidden rounded-md bg-hueco ${className}`}>
      {url && <img src={url} alt="" className="h-full w-full object-contain" />}
    </span>
  );
}
