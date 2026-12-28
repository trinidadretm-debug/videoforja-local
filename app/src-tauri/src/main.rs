#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod servicio;

use servicio::{Conexion, Fallo, Servicio};
use tauri::{Manager, RunEvent, State};

/// Abre el servicio si hace falta y devuelve dónde escucha y su clave.
#[tauri::command(async)]
fn conectar(servicio: State<Servicio>) -> Result<Conexion, Fallo> {
    servicio.conectar()
}

/// Muestra un clip en el Explorador. Solo acepta archivos de la carpeta de clips.
#[tauri::command(async)]
fn mostrar_clip(servicio: State<Servicio>, archivo: String) -> Result<(), Fallo> {
    mostrar(servicio.clip(&archivo)?)
}

/// Muestra un video exportado, que puede estar en cualquier disco del equipo.
#[tauri::command(async)]
fn mostrar_exportado(ruta: String) -> Result<(), Fallo> {
    mostrar(servicio::exportado(&ruta)?)
}

#[tauri::command(async)]
fn mostrar_registro(servicio: State<Servicio>) -> Result<(), Fallo> {
    mostrar(servicio.registro()?)
}

#[tauri::command(async)]
fn abrir_manual(servicio: State<Servicio>) -> Result<(), Fallo> {
    let ruta = servicio.manual()?;
    tauri_plugin_opener::open_path(&ruta, None::<&str>)
        .map_err(|_| Fallo::nuevo("No se pudo abrir el manual.", format!("Ábrelo desde {}", ruta.display())))
}

fn mostrar(ruta: std::path::PathBuf) -> Result<(), Fallo> {
    tauri_plugin_opener::reveal_item_in_dir(&ruta).map_err(|_| {
        Fallo::nuevo("No se pudo abrir el Explorador.", format!("Busca el archivo en {}", ruta.display()))
    })
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(v) = app.get_webview_window("main") {
                let _ = v.unminimize();
                let _ = v.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(Servicio::default())
        .invoke_handler(tauri::generate_handler![conectar, mostrar_clip, mostrar_exportado, mostrar_registro, abrir_manual])
        .build(tauri::generate_context!())
        .expect("no se pudo abrir VideoForja")
        .run(|app, evento| {
            if let RunEvent::Exit = evento {
                app.state::<Servicio>().cerrar();
            }
        });
}
