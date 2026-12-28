import { Carpeta } from "../componentes/Carpeta";
import { useEffect, useState } from "react";
import { CajaFallo, Opciones } from "../componentes/basicos";
import { Exportaciones } from "../componentes/Exportaciones";
import { useAccion, useServicio } from "../servicio/estado";
import { elegirDestino } from "../servicio/plataforma";
import type { Resolucion, Union } from "../servicio/tipos";
import { cargarLetras, dibujarTexto, medidaSalida } from "./dibujo";
import { total, type Documento, type Medios } from "./modelo";

export function PanelExportar({ id, doc, medios }: { id: number; doc: Documento; medios: Medios }) {
  const { cliente } = useServicio();
  const [formato, ponerFormato] = useState<Union["formato"]>("h264");
  const [resolucion, ponerResolucion] = useState<Resolucion>("original");
  const [hecho, ponerHecho] = useState(false);
  const [textos, ponerTextos] = useState<number | null>(null);
  useEffect(() => ponerHecho(false), [doc]);
  const { ocupado, fallo, hacer } = useAccion();
  const faltan = doc.clips.filter((c) => c.medio && medios[c.medio]?.disponible === false).length;

  /** Los textos se envían ya dibujados: salen con la misma letra que en la vista previa. */
  async function titulos(): Promise<Record<number, string>> {
    await cargarLetras();
    const [w, h] = medidaSalida(doc, resolucion);
    const escritos = doc.clips.filter((c) => c.texto?.contenido.trim());
    const distintos = [...new Map(escritos.map((c) => [JSON.stringify(c.texto), c.texto!]))];
    const hechos = new Map<string, string>();
    for (let i = 0; i < distintos.length; i += 8) {
      if (distintos.length > 40) ponerTextos(i / distintos.length);
      await Promise.all(distintos.slice(i, i + 8).map(async ([clave, t]) => {
        const png = dibujarTexto(t, w, h)!.toDataURL("image/png").split(",")[1];
        hechos.set(clave, (await cliente.hacer<{ id: string }>("/titulos", { png })).id);
      }));
    }
    ponerTextos(null);
    return Object.fromEntries(escritos.map((c) => [c.id, hechos.get(JSON.stringify(c.texto))!]));
  }
  const lanzar = (como: boolean) =>
    void hacer(async () => {
      let destino: string | null = null;
      if (como && !(destino = await elegirDestino(formato === "webm" ? "webm" : "mp4"))) return;
      await cliente.hacer(`/proyectos/${id}/exportar`, { doc, titulos: await titulos(), formato, resolucion, destino, reemplazar: como });
      ponerHecho(true);
    });
  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-2 font-semibold">
        Formato
        <select className="campo min-h-11" value={formato} onChange={(e) => ponerFormato(e.target.value as Union["formato"])}>
          <option value="h264">MP4, H.264 (el más compatible)</option>
          <option value="h265">MP4, H.265 (ocupa menos)</option>
          <option value="webm">WebM, VP9 (más lento)</option>
        </select>
      </label>
      <Opciones<Resolucion> titulo="Resolución" valor={resolucion} elegir={ponerResolucion} opciones={[{ valor: "original", texto: "Original" }, { valor: "480", texto: "480p" }, { valor: "720", texto: "720p" }, { valor: "1080", texto: "1080p" }]} />
      <p className="font-mono text-[13px]">{medidaSalida(doc, resolucion).join(" x ")}</p>
      {faltan > 0 && <p role="alert" className="text-mal">Faltan archivos originales. Vuelve a localizarlos en Archivos antes de exportar.</p>}
      {fallo && <CajaFallo fallo={fallo} />}
      {ocupado && textos != null && <p role="status" className="text-sm text-suave">Preparando los textos <span className="font-mono text-[13px]">{Math.floor(textos * 100)} %</span></p>}
      {hecho && <p role="status" className="text-bien">Exportación añadida. Puedes seguir editando.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="boton-principal flex-1" disabled={ocupado || !total(doc) || faltan > 0} onClick={() => lanzar(false)}>{ocupado ? "Preparando…" : "Exportar video"}</button>
        <button type="button" className="boton" disabled={ocupado || !total(doc) || faltan > 0} onClick={() => lanzar(true)}>Guardar como…</button>
      </div>
      <Carpeta />
      <Exportaciones />
    </div>
  );
}
