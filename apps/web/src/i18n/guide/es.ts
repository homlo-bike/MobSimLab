import type { Guide } from "./types";

/** The guide to the whole app in Spanish (see `en.ts`). */
export const guideEs: Guide = [
  {
    id: "start",
    title: "Primeros pasos",
    body: [
      "MobSimLab te permite planificar el transporte público sobre un mapa real: dibuja líneas de autobús, tranvía, metro y tren, prueba si circulan a tiempo y estima lo que cuestan y lo que aportan.",
      "La **página de proyectos** lista los proyectos que puedes abrir. **Nuevo proyecto** pide un nombre, la zona, desde qué empezar (una red vacía o una copia de otro proyecto) y los modos que piensas usar; después el proyecto se abre en **Crear**. Abre el menú de un proyecto (el botón ⋯, un clic derecho o una pulsación larga en el móvil) para cambiarle el nombre, compartirlo, gestionar el acceso, duplicarlo, archivarlo o eliminarlo, o para **Guardar como archivo .mslab**, que contiene todo el proyecto para que conserves una copia o lo lleves a otro MobSimLab.",
      "Los propietarios y los editores modifican un proyecto; los comentaristas añaden comentarios; los lectores solo miran. Tu rol en cada proyecto aparece en su tarjeta.",
    ],
  },
  {
    id: "top-bar",
    title: "La barra superior",
    body: [
      "**MSL** te lleva de vuelta a la página de proyectos (en el móvil lo hace la flecha atrás). Junto a ella está el nombre del proyecto: si puedes modificar el proyecto, haz clic en el nombre para cambiarlo y pulsa Intro o haz clic fuera para conservar el nuevo nombre, o Escape para dejarlo como estaba.",
      "El símbolo que sigue al nombre indica si tu trabajo está guardado. Todo se guarda un momento después de cada cambio; no hay botón de guardar. Una **marca verde** significa guardado, **flechas grises** significan guardando, una **advertencia amarilla** significa que se cortó la conexión y tus cambios se conservan en este dispositivo mientras MobSimLab sigue intentándolo, y un **error rojo** significa que el servidor rechazó el cambio: haz clic para intentarlo de nuevo. Apunta al símbolo para leer los detalles.",
      "Siguen las pestañas: **Sim Lab**, **Crear**, **Esquema**, **SIG**, **Tablas** y **Preferencias**, además de una pestaña por cada complemento que usa el proyecto. En el móvil están en la parte inferior de la pantalla.",
      "A la derecha están **Deshacer** y **Rehacer** (también ⌘Z o Ctrl+Z, y ⌘⇧Z o Ctrl+Y), el **Historial de versiones**, las personas que tienen el proyecto abierto y tu foto, que abre tu menú.",
    ],
  },
  {
    id: "menu",
    title: "Tu menú",
    body: [
      "Haz clic en tu foto, arriba a la derecha. Tu foto viene del inicio de sesión de tu organización (Authentik, por ejemplo); cuando la cambias allí, MobSimLab muestra la nueva en una hora o en tu próximo inicio de sesión. Sin foto ves tus iniciales.",
      "**Ajustes de usuario** muestra tu nombre, tu correo electrónico y tu rol del inicio de sesión, y tu idioma. Su pestaña **Ajustes de la aplicación** contiene el tema (claro, oscuro o el del dispositivo), áreas táctiles más grandes, movimiento reducido y los ferrocarriles existentes en el mapa. Los ajustes se guardan en tu cuenta, así que te siguen a otros dispositivos.",
      "**Agentes conectados** lista las aplicaciones de IA que has conectado. Los propietarios y los administradores ven además **Ajustes de administración**: usuarios, reglas de registro y el registro de auditoría.",
      "**Guía** abre este texto, **Hacer el recorrido** (dentro de un proyecto) señala una por una cada parte de la pantalla, y **Acerca de MobSimLab** da la versión, la licencia y enlaces al código fuente y a la documentación.",
    ],
  },
  {
    id: "map",
    title: "El mapa",
    body: [
      "Arrastra para mover, desplázate o pellizca para acercar, y arrastra con el botón derecho o con dos dedos para girar e inclinar. El cuadro de **búsqueda** encuentra una ciudad, calle, estación o dirección.",
      "El botón **Capas** enumera todas las capas que el mapa puede mostrar: las vías, estaciones, líneas de servicio, paradas de autobús, cocheras, configuraciones de calles y regiones del proyecto, las capas de la herramienta abierta, capas de ayuda (edificios cerca de la red, calles usadas por las líneas) e imágenes. La capa superior se dibuja encima: arrastre una capa por su asa para cambiar el orden, actívela o desactívela y abra sus ajustes para su opacidad (y, en las imágenes, un modo de fusión como multiplicar para el sombreado del relieve). Debajo, el grupo de mapas base funciona igual, siempre por debajo de las capas: el mapa de OpenFreeMap (su estilo se elige en sus ajustes), sus nombres de lugares y calles, y cada imagen aérea o de satélite. Active las que necesite y ordénelas, por ejemplo imágenes aéreas sobre el mapa con los nombres encima.",
    ],
  },
  {
    id: "street-lines",
    title: "Crear: líneas por calle",
    body: [
      "En **Crear**, elige **Ruta por calle** para dibujar líneas de autobús, BRT, trolebús y autobús interurbano sobre las calles. Acércate al nivel de calle; las calles se cargan solas al mover el mapa.",
      "Elige el modo y ponle nombre a la línea, y haz clic en el mapa para colocar paradas: la ruta sigue las calles que el vehículo puede usar, de parada en parada. Arrastra una parada para moverla. El panel muestra la longitud de la línea, el tiempo de recorrido, la frecuencia, el horario y la cochera, y enumera los problemas.",
      "**Cocheras** forma parte de la herramienta de ruta por calle: coloca una cochera y distribuye sus aparcamientos y edificios; las líneas empiezan y terminan allí su jornada.",
    ],
  },
  {
    id: "railways",
    title: "Crear: ferrocarriles",
    body: [
      "Elige **Ruta ferroviaria** para diseñar a escala líneas de tranvía, tren ligero, metro, cercanías, regional, interurbano y alta velocidad: estaciones, vías, desvíos y cruces.",
      "Elige primero el modo: el ancho de vía, la separación entre vías, los radios de curva, las pendientes, las velocidades y los andenes salen de él. Dibuja las estaciones, luego las vías entre ellas, y añade desvíos donde se unen las líneas. El editor comprueba el dibujo con las reglas de diseño del modo a medida que avanzas y muestra las alturas y pendientes a lo largo de la vía.",
      "Las líneas circulan por las vías: dé a cada una sus paradas, su tren y su intervalo, y pulse **Ejecutar simulación** en Sim Lab, que planifica su horario. Sim Lab, el Esquema y las Tablas leen las líneas planificadas.",
      "Otras herramientas de los complementos del proyecto, como teleféricos, transbordadores o bicicletas de carga, aparecen junto a Ruta por calle y Ruta ferroviaria.",
    ],
  },
  {
    id: "simulator",
    title: "Sim Lab",
    body: [
      "**Probar el sistema** ejecuta el proyecto en el servidor: una **Simulación completa** de los años de simulación o **Un periodo** de un día. Marca lo que debe calcular: **Hallar la capacidad máxima**, **Estimaciones de viajeros**, **Simular horas punta de calle** (las líneas de calle en el tráfico, desde sus cocheras y de vuelta) y **Contar conflictos de vehículos**.",
      "La consola de mensajes muestra cada paso mientras se ejecuta; después mira la reproducción en el mapa. Los años de simulación se fijan en **Preferencias**, **Calendario y años**.",
      "**Tiempo de viaje A → B** planifica viajes puerta a puerta por tu red una vez que ha corrido una simulación completa: haz clic en A, luego en B, y elige **Salida a las** o **Llegada antes de**.",
      "Las ejecuciones se guardan en **Simulaciones guardadas** con el escenario que simularon, para que otros puedan abrirlas. Las Tablas toman la demanda de la última simulación completa con **Estimaciones de viajeros**. Para usar una anterior, pulse **Mostrar en Tablas** debajo de ella.",
    ],
  },
  {
    id: "schematic",
    title: "Esquema",
    body: [
      "La pestaña **Esquema** dibuja todas las líneas del proyecto como un plano de transporte, con tramos rectos y de 45° y estaciones compartidas como intercambiadores, y cada línea por separado como un plano de tira. Las paradas de distintas líneas con el mismo nombre y cercanas entre sí son una sola estación. Exporta los planos como imágenes y dibuja zonas tarifarias en el plano de la red para las tarifas por zonas.",
    ],
  },
  {
    id: "gis",
    title: "SIG",
    body: [
      "**Calles**: toca una calle para trazarla tú mismo, tramo a tramo (carriles bus, bici y tranvía, velocidades, catenarias), donde OpenStreetMap se equivoca o para probar un cambio. Las herramientas de líneas y la simulación vial usan tu trazado.",
      "**Regiones**: dibuja o importa zonas e indica lo que sabes de ellas (población, empleos, valor del suelo), que tiene prioridad sobre los datos abiertos. Debajo, **Población** importa WorldPop o GHSL, o tus propios archivos, y elige la capa que usa el proyecto.",
      "Las **Zonas de demanda** son las zonas del modelo de demanda. Debajo, **A pie hasta una parada** mide la cobertura a pie y la distancia entre paradas, y **Acceso a oportunidades** lo que la gente puede alcanzar. El mapa de ruido es una capa: actívalo con el botón de capas.",
    ],
  },
  {
    id: "tables",
    title: "Tablas",
    body: [
      "La pestaña **Tablas** empieza con el resumen de la red, las cantidades de infraestructura, y el servicio y la flota. Luego vienen las **tablas de costes** (costes de construcción y de operación anuales, bajo, medio y alto), las **tablas de beneficios** (viajeros, PIB, valor del suelo, recaudación de impuestos y acceso al empleo y a los servicios), el **modelo de demanda**, los **ingresos por tarifas** y la **evaluación**, que sopesa costes y beneficios año a año, con pruebas de sensibilidad y un análisis multicriterio.",
      "Las cifras son estimaciones fundamentadas para situar el proyecto, no un presupuesto ni una previsión. Cada valor que hay detrás se puede cambiar para el proyecto, con su fuente al lado.",
    ],
  },
  {
    id: "preferences",
    title: "Preferencias",
    body: [
      "La pestaña **Preferencias** contiene lo que se aplica a todo el proyecto: su descripción y su zona, la moneda, el tiempo de recorrido con tráfico, las reglas de diseño por modo, los vehículos (los vehículos del catálogo que usa el proyecto, tus propios vehículos y la flota), el calendario y los años, los valores del modelo de demanda y los complementos que usa el proyecto. Los cambios allí se aplican dondequiera que se use el valor; **Usar el valor de la biblioteca** devuelve uno a su valor.",
      "**Área del proyecto** y **Datos del mapa** (si OpenStreetMap y las alturas del terreno se descargan o se leen en directo) están al principio de la pestaña.",
    ],
  },
  {
    id: "checks",
    title: "Comprobaciones y comentarios",
    body: [
      "La pestaña **Comprobaciones** de la consola de mensajes, en la parte inferior de la pantalla, lista las comprobaciones de cada modo, primero los errores, con las líneas, vías y cocheras afectadas. Elige una para ir a ella.",
      "Comentaristas, editores y propietarios pueden dejar comentarios en el mapa y en los dibujos. La pestaña **Comentarios** de la consola de mensajes los lista.",
    ],
  },
  {
    id: "agents",
    title: "Agentes de IA",
    body: [
      "Conecta Claude u otra aplicación que hable el Model Context Protocol (MCP) desde **Agentes conectados** en tu menú, y pídele que construya escenarios de paradas y líneas, los compruebe con la regla de caminata, los mejore y los compare. El agente usa tu propia cuenta de IA; MobSimLab nunca ejecuta ni paga un modelo de IA. Puedes ver lo que hizo un agente y desconectarlo en cualquier momento.",
    ],
  },
  {
    id: "more",
    title: "Más ayuda",
    body: [
      "La documentación completa, con cada valor y cada método, está enlazada desde **Acerca de MobSimLab** en tu menú. Si algo no funciona como se describe, **Informar de un problema** también está ahí.",
    ],
  },
];
