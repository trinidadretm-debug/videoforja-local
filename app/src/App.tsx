import { useEffect, useRef, useState } from "react";
import { CajaFallo, Dialogo } from "./componentes/basicos";
import { EN_MARCHA } from "./componentes/Exportaciones";
import { Lateral, type Pantalla } from "./componentes/Lateral";
import { Crear } from "./pantallas/Crear";
import { Editor } from "./pantallas/Editor";
import { Modelos } from "./pantallas/Modelos";
import { Unir } from "./pantallas/Unir";
import { useConexion } from "./servicio/estado";
import { alPedirCierre, cerrarVentana } from "./servicio/plataforma";

export function App() {
  const { fase, estado, volverAIntentar } = useConexion();
  const [pantalla, ponerPantalla] = useState<Pantalla>("crear");
  const [proyecto, ponerProyecto] = useState<{ id: number } | null>(null);
  const [conEditor, ponerConEditor] = useState(false);
  const [cerrando, ponerCerrando] = useState(false);

  const generando = !!estado?.trabajos.some((t) => t.estado === "generando");
  const instalando = estado?.instalacion?.estado === "en_marcha";
  const exportando = !!estado?.exportaciones.some((e) => EN_MARCHA.includes(e.estado));
  const escuchando = estado?.transcripcion?.estado === "en_marcha";
  const enMarcha = useRef(false);
  enMarcha.current = fase.tipo === "lista" && (generando || instalando || exportando || escuchando);
  useEffect(
    () =>
      alPedirCierre(() => {
        if (enMarcha.current) ponerCerrando(true);
        return enMarcha.current;
      }),
    [],
  );

  // Al volver a «Unir y editar» se abre lo último que se usó allí.
  const montaje = useRef<Pantalla>("unir");
  const ir = (p: Pantalla) => {
    if (p === "unir" || p === "editor") montaje.current = p;
    if (p === "editor") ponerConEditor(true);
    ponerPantalla(p);
  };
  const abrirEnEditor = (id: number) => {
    ponerProyecto({ id });
    ir("editor");
  };

  if (!estado || fase.tipo === "error")
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-5 p-8">
        <h1 className="text-[28px] leading-tight font-bold">VideoForja Local</h1>
        {fase.tipo === "error" ? (
          <CajaFallo fallo={fase.fallo} conRegistro>
            <button type="button" className="boton-principal" onClick={volverAIntentar}>
              Volver a intentar
            </button>
          </CajaFallo>
        ) : (
          <p role="status" className="text-suave">
            Abriendo el servicio local y revisando los trabajos guardados…
          </p>
        )}
      </main>
    );

  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      <a href="#contenido" className="boton-principal absolute top-2 left-2 z-10 -translate-y-20 focus:translate-y-0">
        Ir al contenido
      </a>
      <Lateral pantalla={pantalla} ir={(p) => ir(p === "unir" ? montaje.current : p)} />
      <main id="contenido" tabIndex={-1} className="min-w-0 flex-1 px-5 py-6 outline-none sm:px-8 sm:py-7">
        {fase.tipo !== "lista" && (
          <p role="status" className="mb-5 rounded-[10px] bg-alto px-4 py-3">
            Se perdió la conexión con el servicio local. Reconectando…
          </p>
        )}
        {/* Crear sigue montada para no perder lo escrito ni la reproducción. */}
        <div hidden={pantalla !== "crear"}>
          <Crear visible={pantalla === "crear"} irAModelos={() => ponerPantalla("modelos")} irAUnir={() => ir("unir")} abrirEnEditor={abrirEnEditor} />
        </div>
        {(pantalla === "unir" || pantalla === "editor") && (
          <div role="group" aria-label="Unir y editar" className="mb-5 flex gap-2 border-b border-carril">
            {([["unir", "Unir"], ["editor", "Editor"]] as const).map(([p, t]) => (
              <button key={p} type="button" aria-pressed={pantalla === p} onClick={() => ir(p)} className="min-h-11 border-b-2 border-transparent px-4 font-semibold hover:bg-alto aria-pressed:border-ambar aria-pressed:text-ambar">{t}</button>
            ))}
          </div>
        )}
        {pantalla === "unir" && <Unir abrirEnEditor={abrirEnEditor} />}
        {/* El editor sigue montado para no perder el historial de deshacer. */}
        {conEditor && (
          <div hidden={pantalla !== "editor"}>
            <Editor visible={pantalla === "editor"} pedido={proyecto} irAModelos={() => ponerPantalla("modelos")} />
          </div>
        )}
        {pantalla === "modelos" && <Modelos />}
      </main>
      {cerrando && (
        <Dialogo titulo={instalando ? "Hay una instalación en marcha" : generando ? "Se está generando un video" : exportando ? "Se está exportando un video" : escuchando ? "Se están creando subtítulos" : "Ya puedes cerrar"} cerrar={() => ponerCerrando(false)}>
          <p>
            {instalando
              ? "Si cierras ahora, la descarga se detiene. Al volver a instalar continúa donde se quedó."
              : !generando && !exportando && !escuchando
                ? "Lo que estaba en marcha ya terminó y está guardado."
              : !generando && !exportando
                ? "Si cierras ahora, se detienen y tendrás que volver a crearlos. El proyecto está guardado."
              : !generando
                ? "Si cierras ahora, la exportación se detiene y tendrás que reintentarla. Los videos originales no cambian."
                : "Si cierras ahora, los clips terminados se conservan. El clip a medias se repite cuando vuelvas y elijas continuar."}
          </p>
          <div className="mt-5 flex flex-wrap justify-end gap-3">
            <button type="button" className="boton" onClick={() => void cerrarVentana()}>
              {instalando || generando || exportando || escuchando ? "Cerrar de todos modos" : "Cerrar"}
            </button>
            <button type="button" className="boton-principal" autoFocus onClick={() => ponerCerrando(false)}>
              Seguir aquí
            </button>
          </div>
        </Dialogo>
      )}
    </div>
  );
}
