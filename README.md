# Revisor de partidas de ajedrez

Página web que revisa partidas de ajedrez con Stockfish directamente en el navegador, al estilo de la revisión de partidas de chess.com.

- Trae tus partidas recientes de **chess.com** o **lichess** escribiendo tu usuario, o pega un **PGN** (también acepta notación en español: C, A, T, D, R).
- Clasifica cada jugada: Teoría, Mejor, Excelente, Buena, Imprecisión, Error, Error grave o Forzada.
- **Explica los errores en palabras**: qué material se pierde con la respuesta del rival y qué se ganaba con la mejor jugada.
- **Teoría de aperturas**: reconoce la apertura y marca hasta qué jugada llegó la teoría (base de datos abierta de lichess).
- **Precisión por fase**: apertura, medio juego y final, por separado.
- **Uso del tiempo**: con los relojes del PGN muestra cuánto pensaste cada jugada y cuenta los errores con poco tiempo o jugando muy rápido.
- **Las 3 mejores jugadas** de cada posición; con un clic se prueba cualquiera.
- **Variantes**: mueve las piezas para probar otras jugadas; el motor clasifica cada una, puede responder, y «Volver a la partida» regresa al punto donde estabas.
- **Entrena tus errores**: te lleva a cada posición donde hubo un error y te pide encontrar la jugada correcta, con pista y solución.
- **Tus patrones**: analiza tus últimas partidas importadas y muestra tu fase más débil, tus aperturas, tu precisión partida a partida y cuántos errores vienen del reloj.
- Tablero con la mejor jugada como flecha, barra de evaluación, gráfico clicable y PGN anotado para copiar.
- **Problemas**: táctica de la base abierta de lichess, por tema (mate en 1, tenedor, clavada…) y dificultad, con problema del día, tu nivel calculado con Elo y tu racha.
- **Aprender**: 8 lecciones (valor de las piezas, tenedor, clavada, descubierta, mate en la última fila, mates básicos, principios y trampas de apertura, y finales) con 132 ejercicios en el tablero, avance guardado por ejercicio y un botón para practicar más con problemas de lichess del mismo tema.

Todo el análisis ocurre en tu navegador: las partidas no se envían a ningún servidor.

## Cómo funciona

| Archivo | Qué hace |
| --- | --- |
| `index.html` | Estructura de la página. |
| `css/styles.css` | Estilos (tema claro y oscuro con `light-dark()`). |
| `js/app.js` | Interfaz: estado de la página, dibujo, eventos, variantes, entrenamiento, importación y patrones. |
| `js/engine.js` | Stockfish en un Web Worker: protocolo UCI y una fila de trabajos para compartir el motor. |
| `js/analisis.js` | Lógica sin pantalla: clasificación, fases, reloj, material, explicaciones y estadísticas. |
| `js/puzzle.js` | Tablero de ejercicios reutilizable: corrige jugadas, responde por el rival, pistas y solución. |
| `js/problemas.js` | Sección Problemas: pide problemas a la API de lichess y calcula tu nivel. |
| `js/aprender.js` | Sección Aprender: lista de lecciones, avance y ejercicios. |
| `js/lecciones.js` | Contenido de las lecciones. Para agregar una, copia un bloque y cambia el texto y los ejercicios. |
| `js/ejercicios.js` | Ejercicios extra de cada lección: generados automáticamente por tema y revisados uno a uno con Stockfish a profundidad 20 (solución única con margen claro), más trampas de apertura conocidas. |
| `lib/chess.js` | Reglas del ajedrez y lectura de PGN ([chess.js](https://github.com/jhlywa/chess.js)). |
| `lib/chessground.*` | Tablero ([chessground](https://github.com/lichess-org/chessground), el de lichess). |
| `lib/stockfish/` | Stockfish 17.1 en WebAssembly y asm.js ([stockfish.js](https://github.com/nmrugg/stockfish.js)). |
| `lib/openings.json` | Aperturas con nombre, generado desde [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) (CC0). |

El flujo de una partida:

1. `parse()` (app.js) lee el PGN, guarda cada posición (FEN), cada jugada y el reloj de los comentarios `[%clk …]`.
2. `analyze()` le pide a Stockfish la evaluación de cada posición (`position fen …` y `go depth …`).
3. `review()` (analisis.js) convierte cada evaluación a probabilidad de ganar y compara antes y después de cada jugada:

   | Pérdida de probabilidad de ganar | Clasificación |
   | --- | --- |
   | Es la jugada del motor, o no pierde nada | Mejor |
   | Menos de 2 % | Excelente |
   | Menos de 5 % | Buena |
   | Menos de 10 % | Imprecisión |
   | Menos de 20 % | Error |
   | 20 % o más | Error grave |

   Las jugadas que siguen el libro de aperturas desde el inicio se marcan como Teoría y no cuentan para la precisión. Si en la partida se jugó la jugada que el motor esperaba, la posición toma la evaluación de la siguiente (analizada una jugada más adelante), para no marcar como error una combinación ganadora que el motor no alcanzaba a ver completa.

4. `explain()` (analisis.js) sigue la línea del motor hasta que el material se estabiliza y describe qué se pierde o qué se ganaba.
5. Las funciones `render…()` dibujan todo. El tablero tiene tres modos: partida, variante (`V`) y entrenamiento (`T`).

Para importar partidas usa las APIs públicas de [chess.com](https://www.chess.com/news/view/published-data-api) (partidas por mes) y de [lichess](https://lichess.org/api) (NDJSON, un JSON por línea). Los problemas vienen de `https://lichess.org/api/puzzle/next` y `/api/puzzle/daily`; si no hay conexión, se usan los ejercicios de las lecciones.

Las secciones se cambian con el `#` de la dirección: `#revisar`, `#problemas` y `#aprender`.

## Probarla en tu PC

Los módulos de JavaScript y el Web Worker no funcionan abriendo `index.html` con doble clic: hace falta un servidor local. Desde la carpeta del proyecto:

```bash
python -m http.server 8000
```

Y abre <http://localhost:8000>.

## Publicarla con GitHub Pages

1. Sube estos archivos a un repositorio público.
2. En el repositorio: **Settings → Pages → Build and deployment → Deploy from a branch**, rama `main`, carpeta `/ (root)`.
3. En uno o dos minutos queda en `https://<tu-usuario>.github.io/<nombre-del-repo>/`.

## Licencia

Este proyecto incluye Stockfish y chessground, que tienen licencia GPLv3, así que el proyecto completo se distribuye bajo **GPLv3** (ver `LICENSE`). chess.js tiene licencia BSD-2-Clause y la base de aperturas de lichess es de dominio público (CC0).
