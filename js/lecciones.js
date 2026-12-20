/*
 * Lecciones de la sección Aprender.
 *
 * Cada ejercicio tiene una posición (fen) y una de dos formas de corregirse:
 *   san: la solución en notación algebraica. Las jugadas impares son tuyas y las pares, las
 *        respuestas del rival, que se juegan solas. En la última jugada vale cualquier mate.
 *   mode 'engine': cualquier jugada que Stockfish considere correcta según `accept`:
 *        'develop' (desarrollo de caballo o alfil sin perder nada) o 'win' (mantiene la victoria).
 * Las soluciones se revisaron con Stockfish 17.
 * Al final se agregan los ejercicios extra de ejercicios.js. `practice` es el tema de lichess
 * que se usa para "Practicar con más problemas".
 */
import { EXTRA } from './ejercicios.js';

export const LESSONS = [
  {
    id: 'valores', practice: 'hangingPiece',
    title: 'Valor de las piezas y piezas colgadas',
    summary: 'Cuánto vale cada pieza y cómo detectar las que quedan sin defensa.',
    body: [
      'Para decidir si un cambio conviene se usa una cuenta aproximada: el <b>peón vale 1</b>, el <b>caballo 3</b>, el <b>alfil 3</b>, la <b>torre 5</b> y la <b>dama 9</b>. El rey no tiene valor porque nunca se cambia.',
      'Una pieza está <b>colgada</b> cuando el rival la puede capturar sin perder nada a cambio: no tiene defensa, o la defensa no alcanza.',
      'Antes de cada jugada hazte dos preguntas: ¿qué cambió con la última jugada del rival? y ¿qué piezas, mías o suyas, quedaron sin defender?'
    ],
    exercises: [
      {
        fen: 'rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3',
        san: ['Nxh4'],
        prompt: 'Las negras sacaron la dama demasiado pronto. ¿Qué captura gana material?',
        after: 'El caballo de f3 atacaba h4 y la dama no tenía defensa: ganas 9 puntos sin dar nada.'
      },
      {
        fen: 'r1bqkbnr/pppp1ppp/2n5/4p1N1/4P3/8/PPPP1PPP/RNBQKB1R b KQkq - 3 3',
        san: ['Qxg5'],
        prompt: 'Juegan las negras. El caballo blanco acaba de saltar a g5. ¿Lo puedes capturar?',
        after: 'Con el peón de e7 fuera de su casilla, la dama ve la diagonal hasta g5, y ninguna pieza blanca defendía al caballo.'
      }
    ]
  },
  {
    id: 'tenedor', practice: 'fork',
    title: 'El tenedor',
    summary: 'Una sola pieza que ataca a dos piezas rivales a la vez.',
    body: [
      'Un <b>tenedor</b> (o ataque doble) es una jugada en la que una sola pieza ataca a dos piezas rivales al mismo tiempo. El rival solo puede salvar una.',
      'El caballo es el rey de los tenedores: ataca en forma de L y sus ataques no se pueden tapar. Si además da jaque, el rival está obligado a ocuparse del rey.',
      'Busca casillas desde las que una de tus piezas ataque a la vez al rey, a la dama o a una pieza sin defensa.'
    ],
    exercises: [
      {
        fen: '6k1/5ppp/2q5/3N4/8/8/5PPP/6K1 w - - 0 1',
        san: ['Ne7+', 'Kf8', 'Nxc6'],
        prompt: 'Las blancas pueden ganar la dama. Busca un jaque que ataque dos piezas.',
        after: 'Ce7+ da jaque y ataca la dama a la vez. Después de mover el rey, el caballo se la come.'
      },
      {
        fen: 'r3k2r/ppp2ppp/8/8/1n6/5N2/PP3PPP/R3K2R b KQkq - 0 1',
        san: ['Nc2+', 'Kd2', 'Nxa1'],
        prompt: 'Juegan las negras. El caballo de b4 puede atacar al rey y a una torre al mismo tiempo.',
        after: 'Cc2+ es el tenedor clásico al rey y a la torre de a1: el rey se aparta y cae la torre.'
      }
    ]
  },
  {
    id: 'clavada', practice: 'pin',
    title: 'La clavada',
    summary: 'Una pieza que no se puede mover sin exponer a otra más valiosa.',
    body: [
      'Una pieza está <b>clavada</b> cuando no se puede mover sin dejar expuesta a otra más valiosa que está detrás, en la misma línea.',
      'Si detrás está el rey, la clavada es <b>absoluta</b>: la pieza clavada solo puede moverse por esa misma línea. Solo los alfiles, las torres y las damas pueden clavar.',
      'Una pieza clavada defiende mal: aprovecha para atacarla otra vez o para ganar lo que tiene detrás.'
    ],
    exercises: [
      {
        fen: '4k3/8/8/4q3/8/8/5PPP/R4K2 w - - 0 1',
        san: ['Re1', 'Qxe1+', 'Kxe1'],
        prompt: 'La dama negra y su rey están en la misma columna. ¿Cómo ganas la dama?',
        after: 'Te1 clava la dama contra el rey: no puede apartarse de la columna. Lo mejor que les queda a las negras es entregarla por la torre.'
      },
      {
        fen: '6k1/4bppp/1p6/8/3Q4/8/6PP/6K1 b - - 0 1',
        san: ['Bc5', 'Qxc5', 'bxc5'],
        prompt: 'Juegan las negras. La dama blanca y su rey están en la misma diagonal.',
        after: 'Ac5 clava la dama contra el rey de g1, y el peón de b6 defiende al alfil. Las blancas tienen que entregar la dama por el alfil.'
      }
    ]
  },
  {
    id: 'descubierta', practice: 'discoveredAttack',
    title: 'Ataque a la descubierta',
    summary: 'Mover una pieza para destapar el ataque de otra.',
    body: [
      'En un <b>ataque a la descubierta</b> mueves una pieza y, al apartarse, deja libre la línea de otra pieza tuya que ataca algo detrás.',
      'Es muy fuerte porque son dos amenazas en una sola jugada. Si la pieza destapada da jaque, se llama <b>jaque a la descubierta</b>. Si dan jaque las dos, es <b>jaque doble</b> y el rival solo puede mover el rey.'
    ],
    exercises: [
      {
        fen: '2q1k3/5ppp/8/8/4N3/8/5PPP/4R1K1 w - - 0 1',
        san: ['Nd6+', 'Kd7', 'Nxc8'],
        prompt: 'El caballo tapa la columna de la torre. ¿A dónde lo mueves para ganar la dama?',
        after: 'Cd6+ es jaque doble: dan jaque el caballo y la torre. El rey tiene que moverse y el caballo captura la dama.'
      }
    ]
  },
  {
    id: 'ultimafila', practice: 'backRankMate',
    title: 'Mate en la última fila',
    summary: 'El rey encerrado detrás de sus propios peones.',
    body: [
      'Cuando el rey está enrocado y sus peones no se han movido, queda encerrado: si una torre o la dama rival llega a su primera fila, puede ser mate.',
      'Para evitarlo se abre una "ventana" moviendo un peón delante del rey (por ejemplo h3 o h6) cuando haya tiempo.',
      'Y al revés: si el rey rival no tiene salida, revisa si puedes llegar a su última fila, aunque tengas que entregar algo para desviar al defensor.'
    ],
    exercises: [
      {
        fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1',
        san: ['Rd8#'],
        prompt: 'Mate en una jugada.',
        after: 'Los peones de f7, g7 y h7 encierran a su propio rey, y la torre da mate desde d8.'
      },
      {
        fen: '2r3k1/5ppp/8/8/8/8/3Q1PPP/3R2K1 w - - 0 1',
        san: ['Qd8+', 'Rxd8', 'Rxd8#'],
        prompt: 'Mate en dos. La torre de c8 defiende la última fila: desvíala.',
        after: 'Dd8+ obliga a la torre a capturar, y la otra torre da mate en d8.'
      }
    ]
  },
  {
    id: 'mates', practice: 'mateIn1',
    title: 'Mates básicos',
    summary: 'Mate con dama, con torre, con dos torres, el ahogado y el mate de la coz.',
    body: [
      'Dar mate es atacar al rey de forma que no pueda escapar, tapar el jaque ni capturar la pieza que lo da.',
      'Con dama y rey contra rey, empuja al rey rival al borde y acerca tu rey: la dama da mate apoyada por él. Ojo con el <b>ahogado</b>: si el rival no tiene jugadas legales y no está en jaque, la partida es tablas.',
      'Con torre y rey, lleva al rey rival al borde y pon tu rey enfrente, con una casilla entre los dos: la torre da mate por el borde. Con <b>dos torres</b> es más fácil todavía: una corta una fila y la otra da jaque en la siguiente, como una escalera.',
      'El <b>mate de la coz</b> lo da un caballo cuando el rey rival está rodeado por sus propias piezas.'
    ],
    exercises: [
      {
        fen: '7k/8/6K1/8/8/8/8/5Q2 w - - 0 1',
        san: ['Qf8#'],
        prompt: 'Mate en una con dama y rey. Cuidado con ahogar al rey.',
        after: 'Hay más de un mate, y cualquiera vale. Una jugada como Df7 sería ahogado: el rey negro no tendría jugadas y la partida acabaría en tablas.'
      },
      {
        fen: '6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1',
        san: ['Nf7#'],
        prompt: 'El rey negro está rodeado por sus piezas. Mate en una.',
        after: 'Cf7# es el mate de la coz: el rey no puede escapar porque sus propias piezas le quitan las casillas.'
      }
    ]
  },
  {
    id: 'apertura', practice: 'opening',
    title: 'Principios y trampas de apertura',
    summary: 'Centro, desarrollo, enroque y las trampas más conocidas.',
    body: [
      'En la apertura busca tres cosas: <b>controlar el centro</b> (las casillas e4, d4, e5 y d5), <b>desarrollar</b> los caballos y alfiles hacia casillas activas y <b>enrocar</b> pronto para poner el rey a salvo.',
      'Evita mover la misma pieza muchas veces, sacar la dama demasiado temprano y mover peones que debilitan a tu rey, como el de f.',
      'Muchas partidas entre principiantes se deciden por <b>trampas de apertura</b> conocidas. Los ejercicios de esta lección incluyen las más comunes, como el mate del pastor, el mate de Legal o la trampa del elefante: conviene reconocerlas para no caer en ellas y para castigarlas.'
    ],
    exercises: [
      {
        fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
        mode: 'engine', accept: 'develop',
        prompt: 'Desarrolla un caballo o un alfil a una buena casilla.',
        after: 'Jugadas como Cf3, Cc3 o Ac4 desarrollan una pieza hacia el centro. Cf3 además ataca el peón de e5.'
      },
      {
        fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',
        san: ['Qh4#'],
        prompt: 'Juegan las negras. Las blancas movieron los peones de f y g y dejaron a su rey expuesto. Mate en una.',
        after: 'Dh4# es el mate del loco: la diagonal de h4 a e1 quedó abierta y nada puede taparla. Por eso no conviene mover sin necesidad los peones que protegen al rey.'
      }
    ]
  },
  {
    id: 'finales', practice: 'pawnEndgame',
    title: 'Finales de rey y peón',
    summary: 'El rey activo, la oposición y cómo defender.',
    body: [
      'En los finales el rey se vuelve una pieza de ataque: llévalo al centro y delante de tus peones.',
      'La <b>oposición</b>: cuando los reyes quedan frente a frente con una casilla entre ellos, el que tiene que mover debe ceder el paso. Tener la oposición (que le toque mover al rival) permite ganar terreno.',
      'Con rey y peón contra rey, si tu rey llega a la sexta fila delante de su peón (y no es un peón de torre), la partida se gana siempre.',
      'Si defiendes, pon tu rey delante del peón rival y busca la oposición: muchas posiciones que parecen perdidas son tablas si el rey no se aleja.'
    ],
    exercises: [
      {
        fen: '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1',
        mode: 'engine', accept: 'win',
        prompt: 'Rey y peón contra rey. Juega una jugada que mantenga la victoria.',
        after: 'Con el rey en la sexta fila delante del peón, las blancas ganan con jugadas como Rd6 o Rf6, que abren paso al peón. Retroceder el rey regala la oposición.'
      }
    ]
  }
];

for (const l of LESSONS) l.exercises.push(...(EXTRA[l.id] || []));
