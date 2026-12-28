import { useEffect, useRef, useState } from "react";
import { Controles } from "./Controles";

/** Reproduce un archivo directamente desde el disco, sin cargarlo entero en memoria. */
export function Reproductor({ url, titulo, duracion }: { url: string; titulo: string; duracion: number }) {
  const video = useRef<HTMLVideoElement>(null);
  const [en, ponerEn] = useState(0);
  const [sonando, ponerSonando] = useState(false);
  const [mudo, ponerMudo] = useState(false);
  const [volumen, ponerVolumen] = useState(1);
  const [falla, ponerFalla] = useState(false);
  useEffect(() => {
    if (video.current) Object.assign(video.current, { muted: mudo, volume: volumen });
  }, [mudo, volumen]);
  const alternar = () => (sonando ? video.current!.pause() : void video.current!.play().catch(() => {}));
  return (
    <section aria-label="Vista previa" className="overflow-hidden rounded-xl bg-hueco">
      {falla ? (
        <p role="status" className="grid aspect-video max-h-[50vh] w-full place-items-center p-6 text-center text-suave">
          Este formato no se puede ver aquí, pero sí se puede unir y exportar.
        </p>
      ) : (
        <video
          ref={video} src={url} playsInline aria-label={`Video: ${titulo}`} className="mx-auto block aspect-video max-h-[50vh] w-full object-contain" onClick={alternar}
          onPlay={() => ponerSonando(true)} onPause={() => ponerSonando(false)} onEnded={() => ponerSonando(false)}
          onTimeUpdate={(e) => ponerEn(e.currentTarget.currentTime)} onError={() => ponerFalla(true)}
          onLoadedMetadata={(e) => !e.currentTarget.videoWidth && ponerFalla(true)}
        />
      )}
      <Controles
        {...{ sonando, alternar, en, mudo, volumen, ponerMudo, ponerVolumen }} total={duracion} apagado={falla}
        buscar={(s) => {
          ponerEn(s);
          if (video.current) video.current.currentTime = s;
        }}
      />
      <p className="truncate px-4 pb-3 text-sm text-suave">{titulo}</p>
    </section>
  );
}
