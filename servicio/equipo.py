"""Detecta la GPU de cualquier marca y mide VRAM, RAM y temperatura en vivo."""
from __future__ import annotations

import asyncio
import ctypes
import logging
import subprocess
import winreg
from ctypes import wintypes

import psutil

log = logging.getLogger("videoforja.equipo")
SIN_VENTANA = subprocess.CREATE_NO_WINDOW
CLASE_VIDEO = r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}"


def _num(texto: str) -> int | None:
    try:
        return round(float(texto))
    except ValueError:
        return None  # «[N/A]» en algunas GPU


def leer_nvidia() -> dict | None:
    try:
        r = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.total,memory.used,temperature.gpu",
                            "--format=csv,noheader,nounits"],
                           capture_output=True, text=True, timeout=10, creationflags=SIN_VENTANA)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if r.returncode or not r.stdout.strip():
        return None
    nombre, total, usada, temp = [x.strip() for x in r.stdout.splitlines()[0].rsplit(",", 3)]
    return dict(nombre=nombre, vram_total_mib=_num(total), vram_mib=_num(usada), temperatura=_num(temp))


def adaptadores() -> list[dict]:
    """Tarjetas de video según el registro de Windows; sirve también para AMD e Intel."""
    salida = []
    with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, CLASE_VIDEO) as clase:
        for i in range(winreg.QueryInfoKey(clase)[0]):
            try:
                with winreg.OpenKey(clase, winreg.EnumKey(clase, i)) as k:
                    nombre = winreg.QueryValueEx(k, "DriverDesc")[0]
                    try:
                        memoria = winreg.QueryValueEx(k, "HardwareInformation.qwMemorySize")[0]
                    except OSError:
                        memoria = 0
            except OSError:
                continue
            salida.append(dict(nombre=nombre, vram_total_mib=memoria // 2**20 if isinstance(memoria, int) else 0))
    return salida


def detectar() -> dict:
    ram = psutil.virtual_memory().total // 2**20
    if n := leer_nvidia():
        return dict(marca="NVIDIA", gpu=n["nombre"], vram_total_mib=n["vram_total_mib"], ram_total_mib=ram)
    mejor = max(adaptadores(), key=lambda a: a["vram_total_mib"], default=None)
    if not mejor:
        return dict(marca="desconocida", gpu="Sin GPU detectada", vram_total_mib=None, ram_total_mib=ram)
    nombre = mejor["nombre"].lower()
    marca = next((m for m, p in (("NVIDIA", "nvidia"), ("AMD", "amd"), ("AMD", "radeon"), ("Intel", "intel"))
                  if p in nombre), "desconocida")
    return dict(marca=marca, gpu=mejor["nombre"], vram_total_mib=mejor["vram_total_mib"] or None, ram_total_mib=ram)


class Monitor:
    """Toma una muestra cada 0,5 s al generar y cada 3 s en reposo. Son valores de todo el equipo."""

    def __init__(self, equipo: dict, publicar):
        self.equipo, self.publicar = equipo, publicar
        self.muestra: dict = {}
        self.pico: dict | None = None
        self.despertar = asyncio.Event()

    async def _tomar(self) -> None:
        n = await asyncio.to_thread(leer_nvidia) if self.equipo["marca"] == "NVIDIA" else None
        m = dict(vram_mib=n and n["vram_mib"], temperatura=n and n["temperatura"],
                 ram_mib=psutil.virtual_memory().used // 2**20)
        self.muestra = m
        if self.pico is not None:
            for k, v in m.items():
                if v is not None:
                    self.pico[k] = max(self.pico.get(k) or 0, v)
        self.publicar(dict(tipo="medicion", **m))

    async def bucle(self) -> None:
        while True:
            try:
                await self._tomar()
            except Exception:
                log.exception("No se pudo medir el equipo")
            self.despertar.clear()
            try:
                await asyncio.wait_for(self.despertar.wait(), 3 if self.pico is None else 0.5)
            except asyncio.TimeoutError:
                pass

    def empezar_pico(self) -> None:
        self.pico = {}
        self.despertar.set()

    def cerrar_pico(self) -> dict:
        pico, self.pico = self.pico or {}, None
        return {k: pico.get(k, self.muestra.get(k)) for k in ("vram_mib", "ram_mib", "temperatura")}


def atar_procesos_hijos() -> int:
    """Mete este proceso en un «job» de Windows: si se cierra a la fuerza, sus motores se cierran con él."""
    class Basico(ctypes.Structure):
        _fields_ = [("a", ctypes.c_int64), ("b", ctypes.c_int64), ("LimitFlags", wintypes.DWORD),
                    ("c", ctypes.c_size_t), ("d", ctypes.c_size_t), ("e", wintypes.DWORD),
                    ("f", ctypes.c_size_t), ("g", wintypes.DWORD), ("h", wintypes.DWORD)]

    class Extendido(ctypes.Structure):
        _fields_ = [("basico", Basico), ("io", ctypes.c_uint64 * 6), ("m", ctypes.c_size_t * 4)]

    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateJobObjectW.restype = k.GetCurrentProcess.restype = wintypes.HANDLE
    k.CreateJobObjectW.argtypes = [wintypes.LPVOID, wintypes.LPCWSTR]
    k.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, wintypes.LPVOID, wintypes.DWORD]
    k.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    job = k.CreateJobObjectW(None, None)
    info = Extendido()
    info.basico.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if not (job and k.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info))
            and k.AssignProcessToJobObject(job, k.GetCurrentProcess())):
        raise ctypes.WinError(ctypes.get_last_error())
    return job  # el sistema lo cierra al terminar el proceso
