<img src="app/src-tauri/icons/icon.png" width="112" alt="">

# VideoForja Local

Genera videos con sonido en tu propio equipo, los une y los edita. Funciona en Windows y no sube nada a internet. Versión 1.2.0.

**[Descargar el instalador](../../releases/latest)** · **[Guía de uso con capturas](docs/GUIA.md)**

![Pantalla Crear, con un video generado](manual/imagenes/crear.webp)

| Editor | Subtítulos automáticos |
|---|---|
| ![El editor](manual/imagenes/editor.webp) | ![Subtítulos creados a partir de la voz](manual/imagenes/subtitulos.webp) |

> LTX-2.3 permite el uso comercial a quien ingrese menos de 10 millones de dólares al año. Los videos generados con Kandinsky son solo para uso no comercial, y la licencia de una de sus piezas excluye la Unión Europea, el Reino Unido y Corea del Sur. Detalles en [Licencias](#licencias).

El resto de este documento es para quien compila o revisa el proyecto.

## Instalar

Descarga el instalador desde [Releases](../../releases/latest) y ábrelo. Trae Python, FFmpeg y el servicio; no pide permisos de administrador.
Los modelos se descargan después, desde la pantalla Modelos.

- Windows 10 u 11 de 64 bits. En Windows 10 puede hacer falta 7-Zip para instalar el motor de video.
- Para generar: GPU NVIDIA con 8 GB de VRAM, 48 GB de RAM (no se ha probado con menos) y unos 60 GB libres. Otras marcas no se han probado. Unir y editar funciona sin GPU.
- El instalador no está firmado: Windows avisa al abrirlo. Su SHA-256 está en la página de cada versión.
- Todo queda en la carpeta elegida, y los videos y proyectos en `datos`. Actualizar los conserva. Desinstalar también, y pregunta antes de borrar los modelos.

## Compilar

Hace falta Git, el Python 3.12 de python.org, Node 22.12 o posterior, Rust estable y las herramientas de C++ de Visual Studio.

```powershell
py -3.12 fase1/descargar.py manifiestos/ltx23.json
```

```powershell
py -3.12 fase1/instalar.py ltx23
```

La descarga ocupa 41 GB. Para Kandinsky (20,4 GB), las mismas órdenes sin `manifiestos/ltx23.json` ni `ltx23`; compilar el instalador necesita su nodo, que instala la segunda.

Si se corta, repite la orden: sigue donde iba y verifica el SHA-256 de cada archivo.

Los subtítulos automáticos y las voces son opcionales y ocupan 2 GB. Se instalan desde Modelos, o con estas órdenes:

```powershell
py -3.12 fase1/descargar.py manifiestos/voz.json
```

```powershell
py -3.12 fase1/instalar.py voz
```

Las bibliotecas de la aplicación:

```powershell
npm --prefix app ci
```

El instalador (unos 5 minutos). La primera vez, Tauri descarga NSIS de su página oficial:

```powershell
py -3.12 instalador/preparar.py
```

El resultado queda en `instalador/salida`. `instalador/preparar.py` reúne lo que se distribuye, con sus licencias, y `instalador/ganchos.nsh` pone el aspecto del asistente y cuida los datos al actualizar y desinstalar.

El icono sale de `app/src/marca.svg`. Si lo cambias, o cambias la versión en `app/package.json`, `app/src-tauri/Cargo.toml` y `app/src-tauri/tauri.conf.json`, repite:

```powershell
node app/iconos.mjs
```

Para probar cambios sin instalar, compila solo el ejecutable:

```powershell
npm --prefix app run tauri build -- --no-bundle
```

## Usar la aplicación

```powershell
& "app/src-tauri/target/release/videoforja.exe"
```

Esa es la compilación sin instalar. La aplicación abre y cierra el servicio local por su cuenta, y lo busca en su misma carpeta o en las de arriba: no la saques del proyecto.

**Crear.** Escribe qué se ve y qué se oye, o parte de una imagen (arrástrala o elige un archivo). Elige duración, formato, calidad
y semilla, y pulsa Generar video o Ctrl + Entrar.

- Más de 5 s se divide en clips. Cada uno empieza en el último fotograma del anterior; la continuidad puede variar.
  Al terminar el último, se unen solos en un archivo dentro de `datos/exportados`, o en la carpeta que elijas con «Cambiar carpeta». Si rehaces un clip, se crea otro archivo unido.
- «Cambiar carpeta» vale para los videos nuevos: los terminados van ahí y los clips, a su subcarpeta `clips`. Si el disco no está conectado, los clips no se dan por perdidos.
- «Regenerar este clip» conserva la versión anterior en el disco. «Quitar» solo lo saca de la lista.
- Lo que escribes se conserva al cerrar. Si algo quedó a medias, al abrir puedes continuar o cancelar lo que falta.

**Unir** (en «Unir y editar»). Añade o arrastra videos MP4, MOV, MKV, WebM o AVI (hasta 60) y pulsa Unir y exportar. El orden se cambia arrastrando o con las flechas.

- Transiciones: corte directo, fundido cruzado, fundido a negro y deslizar, con el sonido fundido a la vez.
- Formatos: MP4 (H.264 o H.265) y WebM (VP9); 480p, 720p, 1080p u original. La forma la decide el primer video; los demás llevan bandas negras si hace falta.
- Si los videos coinciden, la imagen se copia sin recodificar. El sonido siempre se rehace, porque pegarlo tal cual lo retrasa unos 44 ms por clip.
- A los videos sin sonido se les añade silencio. La velocidad es la más alta de la lista, hasta 60 fps.
- MP4 usa la GPU si puede; si está generando un video o falla, usa el procesador y lo dice. WebM siempre usa el procesador.
- Los originales no se modifican ni se copian: si mueves o cambias uno, quítalo de la lista y vuelve a añadirlo.
- El archivo final aparece solo cuando se ha leído entero y comprobado. Tras un corte, pulsa Reintentar.
- Lo hecho con IA lleva «Generado con IA con VideoForja Local» en sus metadatos. Los datos de los originales, como la ubicación, no se copian.

**Editor** (en «Unir y editar»). Crea un proyecto, o pulsa «Abrir en el editor» en un video de Crear o en la lista de Unir.

- Importa videos, música y sonidos (MP3, WAV, M4A, AAC, FLAC, OGG, Opus). «Añadir» pone los videos al final y los sonidos en el cursor.
- Pistas de subtítulos, texto, video, sonido y música; se pueden añadir más. Lo que está en una pista de arriba tapa lo de abajo.
- En la línea de tiempo, arrastra un clip para moverlo o sus bordes para recortarlo. El imán lo acerca a otros clips y al cursor.
- En Ajustes: velocidad (0,25x a 4x), fundidos, transición con el clip anterior, volumen, silencio, separar el sonido, posición, escala, giro,
  opacidad, recorte, brillo, contraste y saturación. En la imagen, un clic elige lo que hay debajo y arrastrar lo mueve.
- Deshacer no tiene límite mientras el proyecto esté abierto. Cada cambio se guarda al momento, y «Versiones» conserva las 10 últimas.
- La vista previa usa copias ligeras (`datos/ligeras`, se pueden borrar con la aplicación cerrada). La exportación usa siempre los originales, que no se modifican.
- Un cambio de velocidad mantiene el tono del sonido.

**Subtítulos** (panel del editor). «Crear subtítulos» escucha la línea de tiempo tal como suena y los coloca en su propia pista.

- Usa el procesador, así que puede trabajar mientras la GPU genera. En este equipo, 50 s de voz tardaron 25 s con el idioma elegido y 33 s con «Detectar».
- Se equivoca en algunas palabras, sobre todo nombres. Corrige el texto en la lista; los tiempos se cambian en la línea de tiempo o en Ajustes.
- El aspecto y la posición son los mismos para todos. Arrastrar uno en la imagen los mueve todos.
- Importa y exporta SRT. Crear o importar sustituye los que hay, y se puede deshacer. Lo que pase del final del montaje no se importa.
- Lo ya escuchado se guarda: repetirlo con el mismo montaje e idioma es inmediato, también después de un corte.

**Voz** (panel del editor). Escribe un texto, elige la voz y la velocidad, escúchala y añádela en el cursor. Va a una pista propia.
Los archivos quedan en `datos/voces`; no los borres si un proyecto los usa. El video exportado queda marcado como generado con IA.

**Mezcla** (panel del editor). Volumen y silencio de cada pista. La música baja sola cuando suena una pista marcada con «Aquí se habla»:
al 30 % si no lo cambias. Las voces creadas aquí ya vienen marcadas; si alguien habla en un video, marca su pista. Todo lo que suene en ella cuenta como voz, también el ruido.

| Tecla | Qué hace |
|---|---|
| Espacio | Reproducir o pausar |
| Flechas; con Mayús | Un fotograma; un segundo |
| Inicio, Fin | Ir al comienzo o al final |
| S | Dividir en el cursor |
| Q, W | Recortar el comienzo o el final hasta el cursor |
| Supr; con Mayús | Borrar; borrar y juntar |
| Ctrl + D | Duplicar |
| Alt + flechas; con Mayús | Mover el clip medio segundo; un fotograma |
| Ctrl + Z, Ctrl + Y | Deshacer, rehacer |
| T, M, N | Añadir texto, silenciar el clip, activar el imán |
| +, -, 0, Ctrl + rueda | Acercar, alejar, ver todo |

**Modelos.** Muestra qué está instalado, los límites de cada licencia y la descarga, que se puede detener y reanudar. «Medir» genera
un clip de verdad y guarda su tiempo y memoria; de ahí salen las estimaciones de Crear. Sin datos se muestra «Sin medir».

«Liberar memoria» cierra el motor sin esperar los 5 minutos de reposo.

## Usar solo el servicio

```powershell
motor/python-servicio/Scripts/python.exe -m servicio
```

Solo atiende en `127.0.0.1`. Al abrir escribe `datos/servicio.json` con el puerto y una clave que cambia cada vez.
Cada petición lleva la cabecera `Authorization: Bearer <clave>`; en `/ws`, el primer mensaje es `{"token": "<clave>"}`.

| Ruta | Para qué |
|---|---|
| `GET /api/estado` | Equipo, mediciones, cola, trabajos y recuperación |
| `GET /api/motores`, `POST /api/motores/{id}/instalar` | Modelos, licencias, requisitos e instalación |
| `POST /api/motores/{id}/aprovechar` | Reconocer en una carpeta los modelos que ya se tienen, por tamaño y SHA-256 |
| `POST /api/carpeta` | Dónde se guardan los videos nuevos; `null` vuelve a la carpeta de datos |
| `GET /api/estimacion` | Tiempo y memoria según lo medido, o «Sin medir» |
| `GET` y `POST /api/trabajos`, `GET /api/trabajos/{id}` | Ver y crear trabajos |
| `POST /api/trabajos/{id}/cancelar`, `/reintentar` | Los clips terminados siempre se conservan |
| `POST /api/clips/{id}/regenerar`, `GET /api/clips/{id}/archivo` | Rehacer un clip (el anterior queda en disco) o verlo |
| `POST /api/cola/pausar`, `/reanudar` | La pausa empieza al acabar el clip en curso |
| `GET` y `POST /api/recuperacion` | Continuar o descartar lo que quedó sin terminar |
| `POST /api/trabajos/{id}/quitar`, `/restaurar` | Sacar un trabajo de la lista o devolverlo; no borra videos |
| `POST /api/imagenes`, `GET /api/imagenes/{id}`, `GET /api/clips/{id}/miniatura` | Imagen inicial y miniaturas |
| `POST /api/motores/{id}/medir`, `GET /api/motores/{id}/mediciones` | Medir este equipo y ver lo medido |
| `POST /api/motores/{id}/instalar/cancelar`, `POST /api/motores/liberar` | Detener una instalación; cerrar el motor |
| `POST /api/medios`, `GET /api/medios/{id}/miniatura` | Añadir videos por su ruta, o clips generados |
| `GET` y `POST /api/union` | Lista guardada y qué se hará al exportarla |
| `POST /api/exportaciones`, y `/{id}/cancelar`, `/reintentar`, `/quitar` | Exportar; quitar no borra el video |
| `GET` y `POST /api/proyectos`, `/{id}`, `/{id}/versiones`, `/{id}/quitar`, `/{id}/restaurar` | Proyectos del editor; quitar no borra videos |
| `POST /api/proyectos/{id}/exportar`, `POST /api/titulos` | Exportar la línea de tiempo; textos ya dibujados |
| `POST /api/medios/preparar`, `GET /api/medios/{id}/onda`, `/tira` | Copias ligeras, forma de onda y fotogramas |
| `GET` y `POST /api/voz` | Voces, licencias y requisitos; crear una voz desde texto |
| `POST /api/subtitulos`, `/cancelar`, `GET /api/subtitulos/{id}` | Crear subtítulos de una línea de tiempo y leerlos |
| `POST /api/subtitulos/leer`, `/guardar` | Leer y guardar archivos SRT |
| `GET /ver/{dirección}` | Reproducir un video; la dirección es al azar y solo vale en esa sesión |
| `POST /api/apagar`, `WS /ws` | Cierre ordenado y eventos en vivo |

### Después de un corte

Los cambios de la cola se escriben en disco al momento y cada clip se guarda al terminar. Al volver a abrir, la cola espera
a que elijas continuar o descartar. Si continúas, solo se repite el clip que estaba a medias.
Si la lista de trabajos se daña, se aparta sin borrarla y se usa la copia hecha en el último arranque.

## Generar un clip suelto

Sirve para diagnosticar el motor. Cierra antes el servicio.

```powershell
motor/python-servicio/Scripts/python.exe fase1/generar.py --ve "A lighthouse at sunset" --oye "Waves and seagulls"
```

Opciones: `--motor` (`ltx23` o `kandinsky6`), `--imagen` (imagen inicial), `--ancho`, `--alto` (múltiplos de 32), `--fotogramas` (8n+1), `--semilla` y `--nombre`.
El video queda en `datos/clips`; los tiempos, la memoria y la verificación se muestran al terminar.
Para que un personaje hable, usa `--dice`.

Para que alguien hable, el modelo necesita las palabras exactas (campo «Qué dicen»); sin ellas se las puede inventar.
LTX-2.3 las dijo exactas en español en todas las pruebas (13 clips), con Whisper como oyente. Kandinsky, en inglés, en dos de dos; en español deformó alguna en cuatro de cuatro, y sigue mejor las descripciones en inglés.

### Mediciones en RTX 3070 Ti de 8 GB (5 s)

LTX-2.3, 8 pasos, 28/12/2026. Una medición por fila:

| Tamaño | Tiempo | VRAM máxima del equipo | RAM máxima del equipo |
|---|---|---|---|
| 576 x 576 | 1 min 38 s | 7739 MiB | 28,5 GiB |
| 768 x 448 | 1 min 29 s | 7763 MiB | 30,1 GiB |
| 768 x 448, desde una imagen | 1 min 39 s | 7679 MiB | 31,0 GiB |
| 736 x 736 (alta) | 2 min 2 s | 7628 MiB | 29,4 GiB |
| 960 x 544 (alta) | 1 min 56 s | 7717 MiB | 31,0 GiB |

El motor tardó además de 21 a 25 s en arrancar. ComfyUI se abre con `--disable-pinned-memory`: sin esa opción ganaba hasta 21 s por clip, pero usaba 46 GiB de RAM, y una de ocho veces Windows no pudo leer el modelo (error 1450).

Kandinsky, 10 pasos, 27/12/2026:

| Tamaño | Tiempo | VRAM máxima del equipo | RAM máxima del equipo |
|---|---|---|---|
| 512 x 512 | 2 min 29 s | 7690 MiB | 28,4 GiB |
| 768 x 512 | 4 min 10 s | 7653 MiB | 30,2 GiB |
| 768 x 432 | 3 min 23 s | 7452 MiB | 32,1 GiB |
| 768 x 432, continuando otro clip | 3 min 27 s | 7280 MiB | 33,8 GiB |
| 512 x 512, desde una imagen | 2 min 25 s | 7558 MiB | 33,6 GiB |
| 864 x 480 (alta) | 4 min 38 s | 7505 MiB | 33,4 GiB |
| 480 x 864 (alta) | 4 min 38 s | 7290 MiB | 33,6 GiB |

El tiempo no incluye unos 15 s de arranque del motor.

## Pruebas

```powershell
motor/python-servicio/Scripts/python.exe pruebas/todas.py
```

Las pantallas y la aplicación completa, con un motor de prueba que crea videos con FFmpeg (cada una abre una ventana durante un minuto; ejecútalas de una en una):

```powershell
npm --prefix app test
```

```powershell
npm --prefix app run compilar-prueba
```

```powershell
node app/pruebas-ventana/app.mjs
```

```powershell
node app/pruebas-ventana/unir.mjs
```

```powershell
node app/pruebas-ventana/editor.mjs
```

```powershell
node app/pruebas-ventana/voz.mjs
```

`voz.mjs` y parte de las pruebas del servicio usan Piper y Whisper de verdad; sin instalar, las del servicio se saltan.

`app/pruebas-ventana/real_editor.mjs` edita clips ya generados, con una copia de una carpeta de datos.

`pruebas/real_instalador.py` instala, actualiza y desinstala de verdad en una carpeta temporal, en un minuto:

```powershell
py -3.12 pruebas/real_instalador.py "instalador/salida/VideoForja Local 1.2.0 instalador.exe"
```

`app/pruebas-ventana/asistente.ps1` recorre las ventanas del instalador o del desinstalador como una persona, y `app/pruebas-ventana/manual.mjs` revisa el manual.

`app/pruebas-ventana/instalada.mjs` usa una copia instalada con un PATH mínimo: instala los modelos, genera, exporta y cambia la carpeta de sitio. Tarda unos 10 minutos.

`app/pruebas-ventana/capturas.mjs` hace las capturas del manual y de la guía con una copia de una carpeta de datos.

`pruebas/real_unir.py` une clips que ya generó el modelo y tarda segundos.

`app/pruebas-ventana/real.mjs` maneja la aplicación con el modelo de verdad y tarda unos 15 minutos.

Las pruebas del servicio tardan alrededor de un minuto y no usan el modelo de video. La prueba real, con la GPU y cierres forzados, tarda unos 15 minutos
y necesita que `datos/prueba-fase2` no exista. Antes, cierra los programas que usen la GPU. `pruebas/real_corta.py` tarda unos 5 minutos.

```powershell
motor/python-servicio/Scripts/python.exe pruebas/real_cierre_forzado.py
```

### Qué se probó en la versión 1.2.0

En Windows 11, con RTX 3070 Ti de 8 GB, Ryzen 7 PRO 3700 y 48 GB de RAM (27 y 28/12/2026):

- 128 pruebas del servicio, 46 de las pantallas, 2 de la parte en Rust y las de ventana: aplicación 39, unir 21, editor 33, voz 21 de 22, editor con clips reales 5.
  La de voz que falla compara la bajada de la música en la vista previa y en el archivo: se pasó por 0,005 del margen. Un corte simulado depende de los tiempos y falló una vez con el equipo cargado; a solas pasó dos de dos.
- LTX-2.3 con cierre a la fuerza, cancelación y muerte del motor a mitad de un clip (`pruebas/real_corta.py`), y un video pedido desde la ventana. Su descarga se hizo con `fase1/descargar.py`; con el botón Instalar no se ha probado desde cero.
- Una instalación en uso, actualizada de la 1.1.3 a la 1.2.0, con LTX-2.3 añadido desde otro disco con «Ya los tengo descargados» y un clip generado.
- Que hablen con las palabras indicadas (`pruebas/real_habla.py`, con Whisper como oyente): dos clips en español con LTX-2.3 y dos en inglés con Kandinsky, exactos. El acento no se puede medir así. No se ha probado con varias personas hablando.
- Con la 1.1, no repetido en la 1.2.0: el instalador, con sus ventanas y en silencio: instalar en una carpeta con espacios y ñ, actualizar con la aplicación abierta, reparar, instalar una versión anterior, desinstalar conservando o borrando los modelos.
  El asistente se rehízo en la 1.1.2: sus ventanas se recorrieron con un instalador de prueba sin los archivos grandes, no con el definitivo.
- Con la 1.1 y Kandinsky, no repetido: la aplicación instalada, sin usar el Python, Git ni FFmpeg del equipo: instalar los modelos, cortar y continuar, generar, exportar, mover la carpeta y cierre a la fuerza.
  Para no descargar otra vez 20 GB se enlazaron los archivos ya descargados; solo uno pequeño bajó de internet.

Auditoría del código y de las dependencias (27/12/2026). Se corrigió:

- Tras recrear una base de datos dañada, un clip nuevo podía escribirse encima de uno anterior. Ahora el anterior se conserva con otro nombre.
- Una exportación podía reemplazar un archivo creado después de pedirla. Ahora se guarda con otro nombre y lo dice.
- Un archivo en uso podía impedir abrir la aplicación tras un corte.
- Se admitían rutas de red escritas con barras mezcladas.
- Al detener una instalación podía quedar un proceso escribiendo.
- Las bibliotecas del nodo de Kandinsky se instalaban sin versión fija; ahora están en `manifiestos/nodo-versiones.txt`.

Se consultaron en OSV las bibliotecas de Python, npm y Rust. Quedan avisos en piezas que no se usan aquí: `zbus` y `zvariant` (solo Linux) y, dentro de ComfyUI,
`filelock`, `pillow` (ImageMath) y `transformers` (su servidor). ComfyUI solo atiende en `127.0.0.1` y se abre sin conexión.

Los 18 archivos de modelos reales se reconocieron desde otra carpeta del mismo disco en 19 s, sin copiarlos. La copia desde otro disco se probó con archivos pequeños y simulando que no admite enlaces.

Sin probar:

- Otro equipo, Windows 10, un Windows recién instalado (sin WebView2 o sin Visual C++), GPU de otras marcas y menos de 48 GB de RAM.
- Un corte de luz físico (se simuló cerrando los procesos a la fuerza) y un disco lleno.
- La calidad del sonido y de los subtítulos a oído y con grabaciones de personas: se comprobó midiendo y con voces sintéticas.

## Solución de problemas

| Problema | Qué hacer |
|---|---|
| Falta VRAM | Se reintenta solo dos veces: con más descarga a la RAM y con menor resolución. Si aun así falla, cierra programas que usen la GPU. |
| Faltan las bibliotecas de Visual C++ | Instala https://aka.ms/vs/17/release/vc_redist.x64.exe, de Microsoft, y vuelve a abrir. |
| Windows no pudo abrir `comfyui.7z` | Pasa en Windows 10. Instala 7-Zip y pulsa Instalar otra vez; no se repite la descarga. |
| Un clip va lentísimo | Otro programa ocupa la GPU (juegos, IA local). El servicio lo avisa al empezar; ciérralo. Con 5 GB ocupados, un clip no terminó en 15 minutos. |
| El motor de video se cierra o falla | Pulsa reintentar. El detalle está en `datos/registros`. |
| La aplicación dice que falta el servicio | Instalada: ejecuta otra vez el instalador en la misma carpeta. Compilada: repite `fase1/instalar.py` y no muevas el ejecutable fuera del proyecto. |
| "VideoForja ya está abierto" | Ya hay un servicio con esa carpeta de datos; cierra el otro. |
| «El archivo cambió o ya no está» | Se movió, se borró o se editó el original. En Unir, quítalo y vuelve a añadirlo. En el editor, pulsa Localizar en Archivos: conserva las ediciones. |
| «Este formato no se puede ver aquí» | Pasa con AVI y algunos MOV o MKV. Se pueden unir igual; el resultado sí se ve. |
| El editor dice «Sin guardar» | Se reintenta cada 2 s. Libera espacio si lo pide y no cierres hasta que diga «Guardado». |
| Un clip del editor sale negro | Su copia ligera aún se prepara, o falló; Archivos lo indica. Se puede exportar igual. |
| «No se oye a nadie hablar» | Elige la pista donde se habla y comprueba que no está silenciada. El ruido y la música sola no dan subtítulos. |
| Los subtítulos salen en otro idioma o mal | Elige el idioma en vez de «Detectar». |
| La música no baja | Marca la pista de la voz en Mezcla. En la vista previa, espera a que termine de prepararse el archivo. |
| Una exportación falla | Mira si queda espacio y si el archivo está abierto en otro programa, y pulsa Reintentar. |
| El SHA-256 no coincide | El archivo dañado ya se borró; repite la descarga. |

## Licencias

El código de VideoForja Local usa la [licencia MIT](LICENSE). Los modelos, las voces y los programas de otros conservan la suya: la MIT no cambia sus límites, como el uso no comercial de los videos hechos con Kandinsky.

El origen, la versión y el hash de cada archivo están en `manifiestos/ltx23.json`, `manifiestos/fase1.json` y `manifiestos/voz.json`.
La carpeta `licencias` de la aplicación instalada lleva los textos completos de lo que se distribuye y dónde está el código de FFmpeg.

| Componente | Licencia |
|---|---|
| LTX-2.3 destilado, de Lightricks | LTX-2 Community: gratis, también para uso comercial, **si se ingresan menos de 10 millones de dólares al año** |
| Gemma 3 12B, de Google (lee el texto para LTX-2.3) | Gemma Terms of Use, con una lista de usos prohibidos |
| Kandinsky 6.0 Lite destilado, nodos `kandinsky6` | MIT |
| VAE de audio de MMAudio (`v1-44.pth`) | **CC BY-NC 4.0: solo uso no comercial** |
| VAE de video HunyuanVideo | Tencent Hunyuan Community: **excluye la UE, el Reino Unido y Corea del Sur** |
| BigVGAN v2, CLIP-L | MIT |
| Qwen2.5-VL 7B | Apache 2.0 |
| FastAPI, Uvicorn, aiohttp, psutil y demás paquetes de `servicio/requisitos.txt` | MIT, BSD, Apache 2.0 y PSF |
| Python 3.12, incluido en el instalador | PSF |
| Tauri y sus complementos, React, Vite, Tailwind CSS | MIT o Apache 2.0 |
| Archivo, JetBrains Mono (tipografías incluidas) | SIL OFL 1.1 |
| ComfyUI (se descarga) y FFmpeg (compilación GPL, incluido como programa aparte) | GPL-3.0 |
| Whisper large-v3-turbo (OpenAI), faster-whisper, CTranslate2, ONNX Runtime | MIT |
| PyAV y demás paquetes de `servicio/voz/requisitos.txt` | BSD, MIT, Apache 2.0, MPL 2.0 y PSF |
| Piper, con eSpeak NG (programa aparte, no se mezcla con el código de VideoForja) | GPL-3.0 |
| Voz davefx (España) | CC0 |
| Voz ald (México) | Dominio público (Unlicense) |
| Voces Sharvard (España, mujer y hombre) | **CC BY 3.0: cita la fuente si publicas** |

Cita para las voces Sharvard: Aubanel, V., García Lecumberri, M. L. y Cooke, M. (2014), *The Sharvard Corpus*,
https://datashare.ed.ac.uk/handle/10283/574, CC BY 3.0. La voz sintética es una adaptación hecha con Piper.
