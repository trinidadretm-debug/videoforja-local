# Guía de uso de VideoForja Local

Del instalador al primer video exportado. El [manual completo](../manual/Manual%20de%20VideoForja.html) viene con la aplicación: ábrelo con «Abrir el manual», en el menú de la izquierda.

1. [Instalar](#1-instalar)
2. [Descargar los modelos](#2-descargar-los-modelos)
3. [Crear un video](#3-crear-un-video)
4. [Unir varios videos](#4-unir-varios-videos)
5. [Editar](#5-editar)
6. [Añadir una voz](#6-añadir-una-voz)
7. [Crear subtítulos](#7-crear-subtítulos)
8. [Ajustar el sonido](#8-ajustar-el-sonido)
9. [Exportar](#9-exportar)
10. [Si algo falla](#10-si-algo-falla)

## 1. Instalar

Necesitas Windows 10 u 11 de 64 bits. Para generar videos hace falta además una GPU NVIDIA con 8 GB de VRAM. La aplicación se ha probado con 48 GB de RAM; con menos no se sabe si funciona. Unir y editar no necesita GPU.

1. Descarga el instalador desde [Releases](../../../releases/latest) y ábrelo.
2. Windows avisará de que no está firmado. Pulsa «Más información» y «Ejecutar de todas formas».
3. Elige un disco con unos 45 GB libres si vas a generar videos: los modelos se guardan en esa misma carpeta.

![Primera página del instalador](../manual/imagenes/instalador.webp)

## 2. Descargar los modelos

En **Modelos**, pulsa Instalar, lee los límites de uso y acéptalos. Es lo único que necesita internet.

- **LTX-2.3** (unos 41 GB) genera los videos con sonido y habla bien en español. Es el recomendado.
- **Kandinsky 6.0 Lite** (unos 20 GB) también genera videos con sonido, pero solo habla bien en inglés. No hace falta tener los dos.
- **Subtítulos y voces** (2 GB) es opcional.

Puedes detener la descarga o apagar el equipo: al pulsar Instalar otra vez, continúa donde se quedó.

### Si ya los tienes descargados

Pulsa **Ya los tengo descargados**, acepta los límites y elige la carpeta donde están, por ejemplo la de modelos de ComfyUI. También se busca en sus subcarpetas.

- Solo sirven las versiones exactas que usa VideoForja, aunque el archivo tenga otro nombre. Al terminar verás cuáles se reconocieron y cuáles faltan.
- Tus archivos no se modifican. En el mismo disco que VideoForja no ocupan más espacio; desde otro disco se copian.
- Si están todos, la aplicación instala sola los programas que los usan. Si falta algo, pulsa **Descargar lo que falta e instalar**. Para esto necesitas internet.

![Modelos reconocidos en una carpeta, con lo que falta por descargar](../manual/imagenes/modelos-propios.webp)

«Medir» genera un clip de verdad y anota cuánto tarda. Sin esa medición, Crear muestra «Sin medir» en vez de una estimación.

![Pantalla Modelos, con los límites de uso y las mediciones](../manual/imagenes/modelos.webp)

## 3. Crear un video

1. En **Crear**, escribe qué se ve y qué se oye. Con Kandinsky, mejor en inglés.
2. Elige duración, formato y calidad. Empieza con «Rápida».
3. Pulsa **Generar video** o Ctrl + Entrar.

![Pantalla Crear, con un video terminado](../manual/imagenes/crear.webp)

Ejemplo:

| Campo | Texto |
|---|---|
| Qué se ve | `A red vintage tram moves slowly through a rainy city street at night, neon reflections on the wet pavement. Realistic, cinematic.` |
| Qué se oye | `Rain, tram wheels rumbling on rails, a tram bell.` |

- Si alguien habla, escribe sus palabras exactas en **Qué dicen**: por ejemplo, `¡Hola! Esta manzana está muy rica.` Si no las pones, el modelo se las inventa y a veces cambia de idioma.
- Caben unas 13 palabras por cada 5 s. En videos más largos, escribe al menos una frase por cada clip de 5 s: donde falten, el modelo se inventa las palabras.
- **En español** se pide un acento latino neutro. Con Kandinsky escribe las palabras en inglés, porque en español las deforma; o silencia el clip en el editor y [añade una voz](#6-añadir-una-voz). Los labios no irán sincronizados.
- Para partir de una foto, pulsa «Desde imagen».
- Un video de más de 5 s se hace en varios clips que se unen solos. Si uno no te gusta, elígelo y pulsa «Regenerar este clip».
- En una RTX 3070 Ti de 8 GB, un clip de 5 s tardó entre 1 min 29 s y 2 min 2 s con LTX-2.3, y entre 2 min 25 s y 4 min 38 s con Kandinsky.

## 4. Unir varios videos

1. En **Unir y editar**, pulsa «Añadir videos» o arrástralos.
2. Ordénalos con las flechas o arrastrándolos, y elige la transición entre cada uno.
3. Pulsa **Unir y exportar**.

![Lista de clips con sus transiciones](../manual/imagenes/unir.webp)

Tus archivos originales nunca se modifican.

## 5. Editar

Pulsa «Abrir en el editor» en cualquier video, o crea un proyecto en la pestaña **Editor**.

![El editor, con un título sobre el video](../manual/imagenes/editor.webp)

- Arrastra un clip para moverlo, o sus bordes para recortarlo.
- Elige un clip y abre **Ajustes** para cambiar velocidad, volumen, transición, posición, giro y color.
- «Añadir texto» pone un título en el cursor; arrástralo en la imagen para colocarlo.
- Todo se guarda solo. «Versiones» conserva las 10 últimas.

| Tecla | Qué hace |
|---|---|
| Espacio | Reproducir o pausar |
| S | Dividir en el cursor |
| Q, W | Recortar el comienzo o el final hasta el cursor |
| Supr | Borrar; con Mayús, borrar y juntar |
| Ctrl + Z, Ctrl + Y | Deshacer, rehacer |

El botón «Atajos» muestra las demás.

## 6. Añadir una voz

En el panel **Voz**, escribe el texto, elige la voz y pulsa «Escuchar». Si te gusta, pulsa «Añadir en el cursor».

![Panel Voz, con la voz ya en la línea de tiempo](../manual/imagenes/voz.webp)

## 7. Crear subtítulos

En el panel **Subtítulos**, elige qué pista escuchar y el idioma, y pulsa **Crear subtítulos**. Revisa el texto: se equivoca en algunas palabras, sobre todo en nombres. También importa y exporta archivos SRT.

![Subtítulos creados a partir de la voz](../manual/imagenes/subtitulos.webp)

## 8. Ajustar el sonido

En el panel **Mezcla**, cambia el volumen de cada pista. Marca «Aquí se habla» en la pista donde alguien habla y la música bajará sola en esos momentos. Las voces creadas en la aplicación ya vienen marcadas.

![Panel Mezcla](../manual/imagenes/mezcla.webp)

## 9. Exportar

Elige el formato en el panel **Exportar** del editor, o en la pantalla Unir:

- **MP4, H.264:** se ve en casi todas partes. Es el recomendado.
- **MP4, H.265:** ocupa menos, pero algunos equipos antiguos no lo abren.
- **WebM:** para páginas web. Es el más lento.

El video se guarda en `datos\exportados`, dentro de la carpeta de VideoForja. Para guardar uno en otro sitio, usa «Guardar como…».

Para cambiar la carpeta de todos los videos nuevos, pulsa **Cambiar carpeta** en Crear, en Unir o en el panel Exportar. Allí irán los videos terminados y, en la subcarpeta `clips`, los clips generados. Los que ya tenías se quedan donde están.

Si contiene algo generado con IA, sus datos lo indican.

## 10. Si algo falla

| Qué pasa | Qué hacer |
|---|---|
| Se fue la luz | Abre la aplicación y pulsa Continuar o Reintentar. Lo terminado se conserva. |
| No se encuentra la carpeta de los videos | Conecta su disco, o elige otra carpeta en Crear, y pulsa Reintentar. Los clips no se pierden. |
| Un clip va lentísimo | Cierra los programas que usen la tarjeta gráfica, como juegos u otras IA. |
| Faltan las bibliotecas de Visual C++ | Instala [las de Microsoft](https://aka.ms/vs/17/release/vc_redist.x64.exe) y vuelve a abrir. |
| La instalación menciona 7-Zip | Pasa en Windows 10: instala 7-Zip y pulsa Instalar otra vez. |

Hay más casos en la [solución de problemas](../README.md#solución-de-problemas).

## Antes de publicar un video

- Con LTX-2.3 se permite el uso comercial a personas y empresas que ingresen menos de 10 millones de dólares al año.
- Los videos hechos con Kandinsky son **solo para uso no comercial**, y la licencia de una de sus piezas excluye la Unión Europea, el Reino Unido y Corea del Sur.
- Si usas una voz Sharvard, cita: «Corpus Sharvard (Aubanel, García Lecumberri y Cooke, 2014), CC BY 3.0».
- Unir y editar tus propios videos no tiene estos límites.
