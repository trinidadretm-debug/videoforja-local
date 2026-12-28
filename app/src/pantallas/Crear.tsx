import { useCallback, useState } from "react";
import { Avisos } from "../componentes/Avisos";
import { ColaTrabajos } from "../componentes/ColaTrabajos";
import { Formulario } from "../componentes/Formulario";
import { Visor } from "../componentes/Visor";
import { useServicio } from "../servicio/estado";

export function Crear({ visible, irAModelos, irAUnir, abrirEnEditor }: { visible: boolean; irAModelos: () => void; irAUnir: () => void; abrirEnEditor: (id: number) => void }) {
  const { estado } = useServicio();
  const [elegido, ponerElegido] = useState<number | null>(null);
  const conVideo = estado.trabajos.filter((t) => t.clips.some((c) => c.resultado));
  // Sin una elección, se muestra el video más reciente.
  const enVisor = conVideo.find((t) => t.id === elegido) ?? conVideo.at(-1) ?? null;
  const alReproducir = useCallback((id: number) => ponerElegido(id), []);
  return (
    <div className="flex flex-col gap-6">
      <Avisos />
      <div className="grid items-start gap-8 xl:grid-cols-[minmax(340px,1fr)_minmax(480px,2fr)]">
        <Formulario visible={visible} irAModelos={irAModelos} alCrear={() => ponerElegido(null)} />
        <section aria-label="Resultado y cola" className="flex min-w-0 flex-col gap-6">
          <Visor key={enVisor?.id ?? "vacio"} trabajo={enVisor} visible={visible} alReproducir={alReproducir} irAUnir={irAUnir} abrirEnEditor={abrirEnEditor} />
          <ColaTrabajos enVisor={enVisor?.id ?? null} ver={ponerElegido} />
        </section>
      </div>
    </div>
  );
}
