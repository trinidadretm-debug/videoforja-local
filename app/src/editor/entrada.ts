import type { Cliente } from "../servicio/cliente";
import type { Medio, PiezaUnion } from "../servicio/tipos";
import type { Documento, Proyecto } from "./modelo";
import { desdeLista } from "./operaciones";

export const crearProyecto = async (cliente: Cliente, nombre: string, doc: Documento) =>
  (await cliente.hacer<Proyecto>("/proyectos", { nombre: nombre.trim().slice(0, 100) || "Proyecto", doc })).id;

/** Abre en el editor una lista de Unir o los clips de un video generado. */
export const proyectoDesde = (cliente: Cliente, nombre: string, piezas: PiezaUnion[], medios: Medio[]) =>
  crearProyecto(cliente, nombre, desdeLista(piezas, Object.fromEntries(medios.map((m) => [m.id, m]))));
