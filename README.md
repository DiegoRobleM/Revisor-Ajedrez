# Revisor de partidas de ajedrez

Página web que revisa partidas de ajedrez con Stockfish directamente en el navegador, al estilo de la revisión de partidas de chess.com.

- Trae tus partidas recientes de **chess.com** o **lichess** escribiendo tu usuario, o pega un **PGN** (también acepta notación en español: C, A, T, D, R).
- Clasifica cada jugada: Mejor, Excelente, Buena, Imprecisión, Error, Error grave o Forzada.
- Calcula la precisión de cada jugador y muestra el momento clave de la partida.
- Tablero con la mejor jugada como flecha, barra de evaluación y gráfico clicable.
- **Variantes:** mueve las piezas en el tablero para probar otras jugadas. El motor clasifica cada una y explica qué era mejor; puede responder automáticamente, y «Volver a la partida» regresa al punto donde estabas.
- Copia la partida como PGN anotado para pegarla en lichess o chess.com.

Todo el análisis ocurre en tu navegador: las partidas no se envían a ningún servidor.

## Cómo funciona

| Archivo | Qué hace |
| --- | --- |
| `index.html` | Estructura de la página. |
| `css/styles.css` | Estilos (tema claro y oscuro con `light-dark()`). |
| `js/app.js` | Toda la lógica: lectura del PGN, motor, clasificación, dibujo e importación. |
| `lib/chess.js` | Reglas del ajedrez y lectura de PGN ([chess.js](https://github.com/jhlywa/chess.js)). |
| `lib/chessground.*` | Tablero ([chessground](https://github.com/lichess-org/chessground), el de lichess). |
| `lib/stockfish/` | Motor Stockfish 17.1 compilado a WebAssembly y a asm.js ([stockfish.js](https://github.com/nmrugg/stockfish.js)). |

El flujo en `js/app.js`:

1. `parse()` lee el PGN y guarda cada posición (FEN) y cada jugada.
2. `analyze()` le pide a Stockfish, que corre en un Web Worker, la evaluación de cada posición por protocolo UCI (`position fen …` y `go depth …`).
3. `classifyAll()` convierte cada evaluación a probabilidad de ganar y compara antes y después de cada jugada:

   | Pérdida de probabilidad de ganar | Clasificación |
   | --- | --- |
   | Es la jugada del motor, o no pierde nada | Mejor |
   | Menos de 2 % | Excelente |
   | Menos de 5 % | Buena |
   | Menos de 10 % | Imprecisión |
   | Menos de 20 % | Error |
   | 20 % o más | Error grave |

   Si en la partida se jugó la jugada que el motor esperaba, la posición toma la evaluación de la siguiente (que se analizó una jugada más adelante). Así no se marca como error una combinación ganadora que el motor no alcanzaba a ver completa.

4. Las funciones `render…()` dibujan el tablero, la lista de jugadas, la barra, el gráfico y el resumen.
5. Las variantes viven en el objeto `V` (posiciones, jugadas, evaluaciones y clasificaciones). `onUserMove()` recibe cada jugada del tablero y `evalVariation()` la analiza con el mismo motor: los análisis de la partida y de la variante se turnan en una fila de trabajos dentro de la clase `Engine`.

Para importar partidas usa las APIs públicas de [chess.com](https://www.chess.com/news/view/published-data-api) (partidas por mes) y de [lichess](https://lichess.org/api) (NDJSON, un JSON por línea).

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

Este proyecto incluye Stockfish y chessground, que tienen licencia GPLv3, así que el proyecto completo se distribuye bajo **GPLv3** (ver `LICENSE`). chess.js tiene licencia BSD-2-Clause.
