import { useEffect, useState, type ReactNode } from "react";
import { Barra, CajaFallo, Dialogo } from "../componentes/basicos";
import { gb, gbDescarga, plural, tiempo } from "../formato";
import { OTROS_MODELOS } from "../otrosModelos";
import { useAccion, useServicio } from "../servicio/estado";
import { elegirCarpeta } from "../servicio/plataforma";
import type { FilaMedicion, Ficha, Instalacion, Motor } from "../servicio/tipos";

export function Modelos() {
  const { estado, motores, voz } = useServicio();
  const { equipo } = estado;
  const [conSonido, ponerConSonido] = useState(false);
  const pasa = (m: { con_sonido: boolean }) => !conSonido || m.con_sonido;
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-8">
      <header className="flex flex-wrap items-end gap-4">
        <div className="mr-auto max-w-2xl">
          <h1 className="mb-1.5 text-[28px] leading-tight font-bold">Modelos para tu equipo</h1>
          <p className="text-suave">
            Detectado: {equipo.gpu}
            {equipo.vram_total_mib ? ` con ${Math.round(equipo.vram_total_mib / 1024)} GB de VRAM` : ""} y {Math.round(equipo.ram_total_mib / 1024)} GB de RAM. Lo que no cabe en la GPU pasa a la RAM y tarda más.
          </p>
        </div>
        <label className="flex min-h-11 items-center gap-2.5">
          <input type="checkbox" className="size-5 accent-ambar" checked={conSonido} onChange={(e) => ponerConSonido(e.target.checked)} />
          Solo con sonido
        </label>
      </header>
      {motores.filter(pasa).map((m) => (
        <Tarjeta
          key={m.id} ficha={m} alTerminar="Ya puedes generar videos."
          sobre={`Clips de ${Math.round(m.segundos_por_clip)} s ${m.con_sonido ? "con sonido" : "sin sonido"}, desde texto${m.con_imagen_inicial ? " o desde una imagen" : ""}.${m.con_sonido ? (m.habla_espanol ? " Habla bien en español." : " Solo habla bien en inglés.") : ""}`}
        >
          <Mediciones motor={m} listo={!m.faltas.length} />
        </Tarjeta>
      ))}
      {voz && <Tarjeta ficha={voz} alTerminar="Ya puedes crear subtítulos y voces en el editor." sobre="Para el editor: escribe los subtítulos de lo que se oye y convierte texto en voz. Usa el procesador, no la GPU." />}
      <section aria-labelledby="titulo-otros">
        <h2 id="titulo-otros" className="text-[19px] font-bold">Otros modelos</h2>
        <p className="mb-3 text-suave">Esta versión no los instala. Nada de esto se ha probado en este equipo.</p>
        <ul>
          {OTROS_MODELOS.filter(pasa).map((m) => (
            <li key={m.nombre} className="grid gap-x-7 gap-y-1 border-t border-carril py-4 md:grid-cols-[3fr_4fr]">
              <div>
                <h3 className="font-semibold">{m.nombre}</h3>
                <p>{m.sobre}</p>
              </div>
              <p className="text-sm text-suave">
                {m.descarga}. <br />
                {m.licencia}
              </p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Tarjeta({ ficha: motor, sobre, alTerminar, children }: { ficha: Ficha; sobre: string; alTerminar: string; children?: ReactNode }) {
  const { cliente, estado } = useServicio();
  const [aceptar, ponerAceptar] = useState<"instalar" | "buscar" | null>(null);
  const { ocupado, fallo, hacer } = useAccion();
  const inst = estado.instalacion?.motor === motor.id ? estado.instalacion : null;
  const buscando = inst?.que === "buscar";
  const instalando = inst?.estado === "en_marcha";
  const listo = !motor.faltas.length;
  const total = motor.licencias.reduce((n, l) => n + l.bytes, 0);
  const instalar = () => cliente.hacer(`/motores/${motor.id}/instalar`, { acepta_licencias: true });
  const trabajando = estado.trabajos.some((t) => t.estado === "generando");
  return (
    <article aria-labelledby={`motor-${motor.id}`} className="flex flex-col gap-5 rounded-xl bg-panel p-6">
      <div className="flex flex-wrap items-start gap-x-7 gap-y-4">
        <div className="min-w-72 flex-[3]">
          <h2 id={`motor-${motor.id}`} className="mb-1 text-xl font-bold">{motor.nombre}</h2>
          <p>{sobre}</p>
        </div>
        <div className="min-w-56 flex-[2] text-sm text-suave">
          <p className={`text-[15px] font-semibold ${listo ? "text-bien" : "text-ambar"}`}>{instalando ? (buscando ? "Buscando tus archivos" : "Instalando") : listo ? "Instalado" : "No disponible todavía"}</p>
          <p>Descarga total de {gbDescarga(total)}</p>
          {!listo && !instalando && motor.por_descargar < total * 0.98 && <p>{motor.por_descargar ? `Faltan ${falta(motor.por_descargar)} por descargar` : "Los modelos ya están; faltan los programas"}</p>}
        </div>
        {instalando ? (
          <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer(() => cliente.hacer(`/motores/${motor.id}/instalar/cancelar`))}>
            Detener
          </button>
        ) : (
          !listo && motor.faltas.every((f) => f.instalar) && (
            <div className="flex flex-wrap gap-3">
              <button type="button" className="boton" disabled={ocupado || trabajando} onClick={() => ponerAceptar("buscar")}>
                Ya los tengo descargados
              </button>
              <button type="button" className="boton-principal" disabled={ocupado || trabajando} onClick={() => ponerAceptar("instalar")}>
                Instalar
              </button>
            </div>
          )
        )}
      </div>
      {!listo && !instalando && motor.faltas.map((f) => <CajaFallo key={f.causa} fallo={f} />)}
      {instalando && (
        <div className="flex flex-col gap-2">
          <p role="status">{inst.etapa}.{!buscando && " Si se corta, continúa donde se quedó."}</p>
          {!!inst.de && inst.paso != null && (
            <>
              <Barra valor={inst.paso / inst.de} etiqueta={buscando ? "Comprobación" : "Descarga"} />
              <p className="font-mono text-[13px] text-suave">{gbDescarga(inst.paso)} de {gbDescarga(inst.de)}</p>
            </>
          )}
        </div>
      )}
      {inst?.resumen && <Resumen r={inst.resumen} listo={listo} />}
      {inst?.resumen && !!inst.resumen.faltan.length && !listo && motor.faltas.every((f) => f.instalar) && (
        <button type="button" className="boton-principal self-start" disabled={ocupado || trabajando} onClick={() => void hacer(instalar)}>
          Descargar lo que falta ({falta(motor.por_descargar)}) e instalar
        </button>
      )}
      {inst?.estado === "terminada" && !buscando && <p role="status" className="text-bien">Instalación completa. {alTerminar}</p>}
      {inst?.estado === "cancelada" && !listo && <p role="status">{buscando ? "Búsqueda detenida. Lo ya reconocido se conserva." : "Instalación detenida. Lo descargado se conserva."}</p>}
      {inst?.error && <CajaFallo fallo={inst.error} conRegistro />}
      {fallo && <CajaFallo fallo={fallo} />}
      <Licencias motor={motor} />
      {children}
      {aceptar && (
        <DialogoLicencias
          motor={motor} buscar={aceptar === "buscar"} cerrar={() => ponerAceptar(null)}
          seguir={() => {
            ponerAceptar(null);
            void hacer(async () => {
              if (aceptar === "instalar") return void (await instalar());
              const carpeta = await elegirCarpeta("Carpeta con los modelos");
              if (carpeta) await cliente.hacer(`/motores/${motor.id}/aprovechar`, { acepta_licencias: true, carpeta });
            });
          }}
        />
      )}
    </article>
  );
}

const falta = (bytes: number) => (bytes < 1e8 ? "menos de 0,1 GB" : gbDescarga(bytes));

function Resumen({ r, listo }: { r: NonNullable<Instalacion["resumen"]>; listo: boolean }) {
  const pocos = r.faltan.length <= 3;
  return (
    <div role="status" className="flex flex-col gap-2">
      <p className={`font-semibold ${r.encontrados.length ? "text-bien" : "text-ambar"}`}>
        {r.encontrados.length ? `${r.encontrados.length === 1 ? "Se reconoció" : "Se reconocieron"} ${plural(r.encontrados.length, "archivo", "archivos")}, sin descargar nada.` : r.faltan.length ? `En esa carpeta no está lo que falta${pocos ? `: ${r.faltan.join(", ")}` : ""}.` : "Ya tenías todos los modelos."}
      </p>
      {!!r.encontrados.length && <Lista cosas={r.encontrados} />}
      {!!r.distintos.length && <p>Estos se llaman igual, pero son otra versión y no sirven: {r.distintos.join(", ")}.</p>}
      {pocos && !!r.encontrados.length && !!r.faltan.length && <p>Falta: {r.faltan.join(", ")}.</p>}
      {!pocos && (
        <details>
          <summary className="flex min-h-11 items-center underline underline-offset-3 hover:text-ambar">Ver lo que falta ({r.faltan.length})</summary>
          <Lista cosas={r.faltan} />
        </details>
      )}
      {!listo && <p>{r.faltan.length ? "Todavía no se puede usar: descarga lo que falta o elige otra carpeta donde esté." : "Pulsa Instalar para añadir los programas que los usan."}</p>}
    </div>
  );
}

const Lista = ({ cosas }: { cosas: string[] }) => (
  <ul className="list-disc space-y-1 pl-5">
    {cosas.map((c) => (
      <li key={c}>{c}</li>
    ))}
  </ul>
);

function Limites({ motor }: { motor: Ficha }) {
  if (!motor.limites.length) return null;
  return (
    <ul className="list-disc space-y-1 pl-5">
      {motor.limites.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  );
}

function TablaLicencias({ motor }: { motor: Ficha }) {
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={`Licencias de cada archivo de ${motor.nombre}`}>
      <table className="w-full min-w-[560px] text-left text-sm">
        <thead className="text-suave">
          <tr>
            <th className="py-2 pr-4 font-medium">Archivo</th>
            <th className="py-2 pr-4 font-medium">Licencia</th>
            <th className="py-2 pr-4 font-medium">Origen</th>
            <th className="py-2 text-right font-medium">Tamaño</th>
          </tr>
        </thead>
        <tbody>
          {motor.licencias.map((l) => (
            <tr key={l.nombre} className="border-t border-carril align-top">
              <td className="py-2 pr-4">{l.nombre}</td>
              <td className="py-2 pr-4">{l.licencia}</td>
              <td className="py-2 pr-4 break-all">{l.origen}</td>
              <td className="py-2 text-right font-mono whitespace-nowrap">{l.bytes < 1e8 ? "< 0,1 GB" : gbDescarga(l.bytes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Licencias({ motor }: { motor: Ficha }) {
  return (
    <section aria-label={`Licencia de ${motor.nombre}`}>
      <h3 className="mb-1 font-semibold">Límites de uso</h3>
      <Limites motor={motor} />
      <details className="mt-1">
        <summary className="flex min-h-11 items-center underline underline-offset-3 hover:text-ambar">Ver la licencia de cada archivo</summary>
        <TablaLicencias motor={motor} />
      </details>
    </section>
  );
}

function DialogoLicencias({ motor, buscar, cerrar, seguir }: { motor: Ficha; buscar: boolean; cerrar: () => void; seguir: () => void }) {
  const [si, ponerSi] = useState(false);
  return (
    <Dialogo titulo={buscar ? `Usar tus archivos de ${motor.nombre}` : `Instalar ${motor.nombre}`} cerrar={cerrar}>
      <div className="flex flex-col gap-4">
        {buscar ? (
          <>
            <p>Elige la carpeta donde los tienes, por ejemplo la de modelos de ComfyUI. Se busca también en sus subcarpetas y tus archivos no se modifican.</p>
            <p>Solo sirven las versiones exactas de la tabla, aunque tengan otro nombre. En el mismo disco que VideoForja no ocupan más espacio; desde otro disco se copian.</p>
            <p>Si están todos, después se instalan los programas que los usan. Para eso hace falta internet.</p>
          </>
        ) : (
          <p>{motor.por_descargar ? `Se descargan ${falta(motor.por_descargar)} de modelos de fuentes oficiales y se comprueba cada archivo.` : "Los modelos ya están en el disco."} También se instalan los programas que los usan, y para eso hace falta internet.</p>
        )}
        <Limites motor={motor} />
        <TablaLicencias motor={motor} />
        <label className="flex min-h-11 items-center gap-2.5">
          <input type="checkbox" className="size-5 shrink-0 accent-ambar" checked={si} onChange={(e) => ponerSi(e.target.checked)} />
          He leído los límites de uso y acepto estas licencias
        </label>
        <div className="flex flex-wrap justify-end gap-3">
          <button type="button" className="boton" onClick={cerrar}>Cancelar</button>
          <button type="button" className="boton-principal" disabled={!si} onClick={seguir}>{buscar ? "Elegir carpeta" : "Descargar e instalar"}</button>
        </div>
      </div>
    </Dialogo>
  );
}

const CALIDADES = { rapida: "Rápida", alta: "Alta" };

function Mediciones({ motor, listo }: { motor: Motor; listo: boolean }) {
  const { cliente, estado } = useServicio();
  const [filas, ponerFilas] = useState<FilaMedicion[]>([]);
  const { ocupado, fallo, hacer } = useAccion();
  const terminados = estado.trabajos.reduce((n, t) => n + t.clips.filter((c) => c.resultado).length, 0);
  useEffect(() => {
    let vivo = true;
    cliente.leer<FilaMedicion[]>(`/motores/${motor.id}/mediciones`).then((f) => vivo && ponerFilas(f), () => {});
    return () => {
      vivo = false;
    };
  }, [cliente, motor.id, terminados]);

  const enCurso = (f: FilaMedicion) => estado.trabajos.some((t) => t.motor === motor.id && t.ancho === f.ancho && t.alto === f.alto && t.modo === "texto" && ["en_cola", "generando", "interrumpido"].includes(t.estado));
  const medir = (f: FilaMedicion) =>
    void hacer(() => cliente.hacer(`/motores/${motor.id}/medir`, { formato: f.formato, calidad: f.calidad }));
  return (
    <section aria-label="Prueba tu equipo">
      <h3 className="font-semibold">Prueba tu equipo</h3>
      <p className="mb-2 text-suave">Medir genera un clip de verdad y guarda su tiempo y la memoria máxima de todo el equipo. El clip aparece en Crear.</p>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Mediciones en este equipo">
        <table className="w-full min-w-[640px] text-left">
          <thead className="text-sm text-suave">
            <tr>
              <th className="py-2 pr-4 font-medium">Ajuste</th>
              <th className="py-2 pr-4 font-medium">Clip desde texto</th>
              {motor.con_imagen_inicial && <th className="py-2 pr-4 font-medium">Desde imagen o clip anterior</th>}
              <th className="py-2"><span className="sr-only">Acción</span></th>
            </tr>
          </thead>
          <tbody>
            {filas.filter((f) => !f.con_imagen).map((f) => {
              const imagen = filas.find((x) => x.con_imagen && x.formato === f.formato && x.calidad === f.calidad);
              const nombre = `${CALIDADES[f.calidad]}, ${f.formato}`;
              return (
                <tr key={nombre} className="border-t border-carril align-top">
                  <th scope="row" className="py-3 pr-4 font-medium">
                    {nombre}
                    <span className="block font-mono text-[13px] font-normal text-suave">{f.ancho} x {f.alto}</span>
                  </th>
                  <td className="py-3 pr-4"><Medido m={f.medido} /></td>
                  {motor.con_imagen_inicial && <td className="py-3 pr-4"><Medido m={imagen?.medido ?? null} /></td>}
                  <td className="py-2 text-right">
                    <button type="button" className="boton" disabled={!listo || ocupado || enCurso(f)} aria-label={`Medir ${nombre}`} onClick={() => medir(f)}>
                      {enCurso(f) ? "En la cola" : "Medir"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {fallo && <CajaFallo fallo={fallo} />}
    </section>
  );
}

function Medido({ m }: { m: FilaMedicion["medido"] }) {
  if (!m) return <span className="text-suave">Sin medir</span>;
  return (
    <>
      <span className="font-mono">{tiempo(m.segundos_por_clip)}</span>
      <span className="block text-sm text-suave">
        {m.vram_mib != null && <>VRAM {gb(m.vram_mib)} GB, </>}RAM {gb(m.ram_mib)} GB, {plural(m.muestras, "medición", "mediciones")}
      </span>
    </>
  );
}
