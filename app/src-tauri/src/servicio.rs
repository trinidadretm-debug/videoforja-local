//! Abre y cierra el servicio local de Python. Si la app termina, aunque sea a la fuerza, su entrada
//! estándar se cierra y el servicio se apaga en orden junto con los motores.

use serde::{Deserialize, Serialize};
use std::{
    env, fs,
    os::windows::process::CommandExt,
    path::{Component, Path, PathBuf, Prefix},
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread::sleep,
    time::{Duration, Instant},
};

const SIN_VENTANA: u32 = 0x0800_0000;
const YA_ABIERTO: i32 = 3;
const PAUSA: Duration = Duration::from_millis(100);

#[derive(Clone, Serialize, Deserialize, PartialEq)]
pub struct Conexion {
    puerto: u16,
    token: String,
}

#[derive(Debug, Serialize)]
pub struct Fallo {
    causa: String,
    que_hacer: String,
}

impl Fallo {
    pub fn nuevo(causa: impl Into<String>, que_hacer: impl Into<String>) -> Self {
        Self { causa: causa.into(), que_hacer: que_hacer.into() }
    }
}

#[derive(Default)]
pub struct Servicio(Mutex<Option<Child>>);

/// La carpeta del proyecto es la primera, subiendo desde el ejecutable, que contiene el servicio.
fn raiz() -> Result<PathBuf, Fallo> {
    let exe = env::current_exe().unwrap_or_default();
    exe.ancestors().find(|c| c.join("servicio").join("__main__.py").is_file()).map(Path::to_path_buf).ok_or_else(|| {
        Fallo::nuevo("No se encontró el servicio de VideoForja.", "Deja la aplicación dentro de su carpeta original.")
    })
}

fn datos() -> Result<PathBuf, Fallo> {
    match env::var_os("VIDEOFORJA_DATOS") {
        Some(d) if !d.is_empty() => Ok(PathBuf::from(d)),
        _ => Ok(raiz()?.join("datos")),
    }
}

fn leer(ruta: &Path) -> Option<Conexion> {
    serde_json::from_slice(&fs::read(ruta).ok()?).ok()
}

fn abrir() -> Result<Child, Fallo> {
    let raiz = raiz()?;
    // La aplicación instalada trae su propio Python; en el proyecto se usa el que prepara fase1/instalar.py.
    let python = [raiz.join("python"), raiz.join("motor").join("python-servicio").join("Scripts")]
        .map(|c| c.join("python.exe"))
        .into_iter()
        .find(|p| p.is_file())
        .ok_or_else(|| Fallo::nuevo("Falta el servicio local.", "Vuelve a ejecutar el instalador de VideoForja: tus videos y modelos se conservan."))?;
    let mut orden = Command::new(python);
    orden.arg("-s").env_remove("PYTHONHOME").env_remove("PYTHONPATH"); // ajeno a otros Python del equipo
    // Solo en compilaciones de desarrollo: permite probar la app con un motor de prueba.
    #[cfg(debug_assertions)]
    let guion = env::var_os("VIDEOFORJA_GUION");
    #[cfg(not(debug_assertions))]
    let guion: Option<std::ffi::OsString> = None;
    match guion {
        Some(g) => orden.arg(g),
        None => orden.args(["-m", "servicio"]),
    };
    if cfg!(debug_assertions) {
        orden.args(["--origen", "http://localhost:1420"]);
    }
    orden
        .arg("--con-app")
        .current_dir(&raiz)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(SIN_VENTANA)
        .spawn()
        .map_err(|e| Fallo::nuevo(format!("No se pudo abrir el servicio local: {e}."), "Reinicia el equipo y vuelve a intentarlo."))
}

fn terminar(mut hijo: Child, espera: Duration) {
    drop(hijo.stdin.take());
    let fin = Instant::now() + espera;
    while Instant::now() < fin {
        if !matches!(hijo.try_wait(), Ok(None)) {
            return;
        }
        sleep(PAUSA);
    }
    let _ = hijo.kill();
    let _ = hijo.wait();
}

impl Servicio {
    pub fn conectar(&self) -> Result<Conexion, Fallo> {
        let mut actual = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let datos = datos()?;
        let archivo = datos.join("servicio.json");
        if let Some(hijo) = actual.as_mut() {
            if matches!(hijo.try_wait(), Ok(None)) {
                if let Some(c) = leer(&archivo) {
                    return Ok(c);
                }
            }
            if let Some(h) = actual.take() {
                terminar(h, Duration::from_secs(5));
            }
        }
        let anterior = leer(&archivo); // resto de un cierre brusco: no sirve
        let inicio = Instant::now();
        let mut hijo = abrir()?;
        loop {
            if let Some(c) = leer(&archivo).filter(|c| Some(c) != anterior.as_ref()) {
                *actual = Some(hijo);
                return Ok(c);
            }
            match hijo.try_wait() {
                // Puede ser el servicio de la sesión anterior, que todavía se está cerrando.
                Ok(Some(s)) if s.code() == Some(YA_ABIERTO) => {
                    if inicio.elapsed() > Duration::from_secs(25) {
                        return Err(Fallo::nuevo(
                            "Ya hay un servicio de VideoForja abierto con esta carpeta de datos.",
                            "Cierra la otra ventana de VideoForja o su terminal, y pulsa Volver a intentar.",
                        ));
                    }
                    sleep(Duration::from_secs(1));
                    hijo = abrir()?;
                }
                Ok(Some(_)) => {
                    return Err(Fallo::nuevo(
                        "El servicio local se cerró al arrancar.",
                        format!("Pulsa Volver a intentar. El detalle está en {}", datos.join("registros").join("servicio.log").display()),
                    ))
                }
                _ => {}
            }
            if inicio.elapsed() > Duration::from_secs(120) {
                terminar(hijo, Duration::from_secs(5));
                return Err(Fallo::nuevo("El servicio local tarda demasiado en abrir.", "Pulsa Volver a intentar."));
            }
            sleep(PAUSA);
        }
    }

    pub fn cerrar(&self) {
        if let Some(h) = self.0.lock().unwrap_or_else(|e| e.into_inner()).take() {
            terminar(h, Duration::from_secs(20));
        }
    }

    pub fn clip(&self, archivo: &str) -> Result<PathBuf, Fallo> {
        if Path::new(archivo).is_absolute() {
            return exportado(archivo); // está en la carpeta que eligió la persona
        }
        dentro(&datos()?.join("clips"), archivo)
    }

    pub fn manual(&self) -> Result<PathBuf, Fallo> {
        dentro(&raiz()?.join("manual"), "Manual de VideoForja.html")
    }

    pub fn registro(&self) -> Result<PathBuf, Fallo> {
        dentro(&datos()?.join("registros"), "servicio.log")
    }
}

/// Une la carpeta con una ruta relativa sencilla; rechaza las que saldrían de ella.
fn dentro(carpeta: &Path, relativa: &str) -> Result<PathBuf, Fallo> {
    let r = Path::new(relativa);
    let sencilla = !relativa.is_empty() && !relativa.contains(':') && r.components().all(|c| matches!(c, Component::Normal(_)));
    let ruta: PathBuf = carpeta.components().chain(r.components()).collect();
    if !sencilla || !ruta.is_file() {
        return Err(Fallo::nuevo("No se encontró el archivo.", "Puede que se haya movido o borrado de la carpeta de datos."));
    }
    Ok(ruta)
}

/// Solo videos ya guardados en un disco con letra; nunca rutas de red.
pub fn exportado(ruta: &str) -> Result<PathBuf, Fallo> {
    let r = Path::new(ruta);
    let local = matches!(r.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_)));
    let video = r.extension().is_some_and(|e| e.eq_ignore_ascii_case("mp4") || e.eq_ignore_ascii_case("webm"));
    if !(local && r.is_absolute() && video && r.is_file()) {
        return Err(Fallo::nuevo("No se encontró el video.", "Puede que se haya movido o borrado de su carpeta."));
    }
    Ok(r.components().collect())
}

#[cfg(test)]
mod pruebas {
    use super::*;

    #[test]
    fn solo_archivos_de_la_carpeta() {
        let c = env::temp_dir().join(format!("videoforja-{}", std::process::id()));
        fs::create_dir_all(c.join("clips").join("00001")).unwrap();
        fs::write(c.join("clips").join("00001").join("a.mp4"), b"x").unwrap();
        fs::write(c.join("fuera.txt"), b"x").unwrap();
        let clips = c.join("clips");
        assert!(dentro(&clips, "00001/a.mp4").unwrap().ends_with("00001\\a.mp4"));
        for mala in ["", "../fuera.txt", "..\\fuera.txt", "C:\\Windows\\win.ini", "\\\\x\\y", "/a", "00001", "00001/a.mp4:x", "nada.mp4"] {
            assert!(dentro(&clips, mala).is_err(), "{mala}");
        }
        let video = clips.join("00001").join("a.mp4");
        assert_eq!(exportado(video.to_str().unwrap()).unwrap(), video);
        for mala in ["a.mp4", "\\\\x\\y\\a.mp4", "C:\\Windows\\win.ini", "C:\\no hay.mp4", ""] {
            assert!(exportado(mala).is_err(), "{mala}");
        }
        fs::remove_dir_all(c).unwrap();
    }

    #[test]
    fn encuentra_el_proyecto() {
        assert!(raiz().unwrap().join("servicio").join("api.py").is_file());
    }
}
