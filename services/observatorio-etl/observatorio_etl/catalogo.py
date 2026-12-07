"""Catálogo del Observatorio: temáticas e indicadores con su ficha.

Es la fuente única de verdad: scripts/generar_semilla.py lo convierte en la
migración 0051_observatorio_catalogo.sql y el ETL lo usa en las pruebas sin
base de datos. En producción el ETL lee el catálogo de la base (lo que un
administrador edite desde la web —meta, responsable, notas— manda).
"""
from __future__ import annotations

TEMATICAS = [
    # codigo, eje, nombre, descripcion
    ("T-POB", "territorio", "Población y demografía", "Tamaño, origen y dinámica de la población residente."),
    ("T-VIV", "territorio", "Vivienda y servicios básicos", "Acceso a agua, saneamiento, recolección y calidad de la vivienda."),
    ("T-CON", "territorio", "Conectividad y movilidad", "Telecomunicaciones, transporte terrestre y marítimo."),
    ("T-GOB", "territorio", "Gobernanza y gestión pública", "Capacidad institucional, cooperación, recaudación y Plan Galápagos 2030."),
    ("T-EDU", "territorio", "Educación", "Matrícula, oferta, docentes y resultados educativos."),
    ("T-SAL", "territorio", "Salud", "Mortalidad, cobertura, recursos y desnutrición infantil."),
    ("T-INC", "territorio", "Inclusión y protección social", "Discapacidad, servicios sociales y transferencias."),
    ("T-ECO", "territorio", "Economía y empleo", "Ventas, tejido empresarial, crédito y empleo formal."),
    ("T-TUR", "territorio", "Turismo", "Visitantes, ingresos con TCT, oferta y empleo turístico."),
    ("A-CON", "ambiente", "Conservación", "Superficie protegida y bajo manejo ambiental."),
    ("A-BIO", "ambiente", "Bioseguridad", "Control de especies introducidas y del ingreso de productos."),
    ("A-CLI", "ambiente", "Clima y océano", "Precipitación, temperatura y mareas."),
    ("A-ENE", "ambiente", "Energía, agua y residuos", "Generación, consumo, agua y residuos sólidos."),
    ("R-EME", "riesgos", "Emergencias", "Incidentes atendidos y preparación comunitaria."),
    ("R-SEG", "riesgos", "Seguridad ciudadana", "Delitos, personas desaparecidas y seguridad vial y marítima."),
]


def I(codigo, tematica, nombre, unidad, *, definicion="", formula="", decimales=0, sentido="neutro",
      agregacion="suma", periodicidad="Anual", nivel="Cantón", fuente="", ods=(), pg=(), fase=1,
      tipo="principal", sensible=False, notas=""):
    return dict(codigo=codigo, tematica=tematica, nombre=nombre, unidad=unidad, definicion=definicion,
                formula=formula, decimales=decimales, sentido=sentido, agregacion=agregacion,
                periodicidad=periodicidad, nivel=nivel, fuente=fuente, ods=list(ods), pg=list(pg), fase=fase,
                tipo=tipo, sensible=sensible, notas=notas)


INDICADORES = [
    # ── Población ─────────────────────────────────────────────────────────
    I("POB-01", "T-POB", "Población residente", "personas", definicion="Personas que residen habitualmente en el territorio.",
      formula="Conteo de personas residentes", periodicidad="Censal; anual con proyecciones INEC", nivel="Parroquia",
      fuente="INEC, Censo 2022 (tabulados SNP); proyecciones INEC", ods=["11"], pg=["C1"],
      notas="Denominador de todas las tasas. Mientras no se carguen proyecciones, las tasas de otros años usan el censo 2022 y quedan con calidad 'aceptable'."),
    I("POB-02", "T-POB", "Población nacida fuera de Galápagos", "%", decimales=1, agregacion="ninguna",
      definicion="Porcentaje de residentes que nacieron en otra provincia o en otro país.",
      formula="(Nacidos en otro lugar del país + nacidos en otro país) ÷ población × 100", periodicidad="Censal",
      fuente="INEC, Censo 2022", ods=["10"], pg=["C3"]),
    I("POB-03", "T-POB", "Tasa bruta de natalidad", "por mil habitantes", decimales=1, agregacion="ninguna",
      definicion="Nacidos vivos de madres residentes por cada mil habitantes.", formula="AUX-NAC ÷ POB-01 × 1.000",
      fuente="INEC, ENV; población INEC", ods=["3"], pg=["C1"]),
    I("POB-04", "T-POB", "Tasa bruta de mortalidad", "por mil habitantes", decimales=1, agregacion="ninguna",
      sentido="descendente", definicion="Defunciones de residentes por cada mil habitantes.", formula="AUX-DEF ÷ POB-01 × 1.000",
      fuente="INEC, EDG; población INEC", ods=["3"], pg=["C1"]),
    I("POB-05", "T-POB", "Nacimientos en madres adolescentes", "%", decimales=1, agregacion="ninguna", sentido="descendente",
      definicion="Porcentaje de nacidos vivos cuya madre tenía de 10 a 19 años.",
      formula="Nacidos vivos de madres de 10 a 19 años ÷ nacidos vivos × 100", fuente="INEC, ENV", ods=["3", "5"], pg=["C1"],
      sensible=True),
    I("POB-06", "T-POB", "Tasas de nupcialidad y divorcio", "por mil habitantes", decimales=2, agregacion="ninguna",
      definicion=("Matrimonios y divorcios de residentes (residencia habitual del contrayente hombre, como el INEC) por"
          " cada mil habitantes."),
      formula="AUX-MAT o AUX-DIV ÷ POB-01 × 1.000", fuente="INEC, EMA y EDV", pg=["C1"],
      notas=("El INEC expresa la tasa de divorcios por 10.000 habitantes: para comparar, multiplique la del "
          "observatorio por 10.")),
    I("POB-07", "T-POB", "Transeúntes ingresados", "personas", periodicidad="Mensual", nivel="Provincia",
      definicion="Ingresos registrados con la Tarjeta de Control de Tránsito en categoría transeúnte, por motivo.",
      formula="Conteo de TCT con categoría transeúnte", fuente="CGREG, registro TCT", ods=["10"], pg=["G1"]),
    # ── Vivienda ──────────────────────────────────────────────────────────
    I("VIV-01", "T-VIV", "Viviendas con agua de red pública", "%", decimales=1, agregacion="ninguna", sentido="ascendente",
      periodicidad="Censal", nivel="Parroquia", formula="Viviendas ocupadas con agua de red pública ÷ viviendas ocupadas × 100",
      fuente="INEC, Censo 2022", ods=["6"], pg=["C1", "H1"]),
    I("VIV-02", "T-VIV", "Viviendas con alcantarillado", "%", decimales=1, agregacion="ninguna", sentido="ascendente",
      periodicidad="Censal", nivel="Parroquia", formula="Viviendas conectadas a red pública de alcantarillado ÷ viviendas ocupadas × 100",
      fuente="INEC, Censo 2022", ods=["6"], pg=["C1", "H1"]),
    I("VIV-03", "T-VIV", "Viviendas con recolección de basura", "%", decimales=1, agregacion="ninguna", sentido="ascendente",
      periodicidad="Censal", nivel="Parroquia", formula="Viviendas que eliminan la basura por carro recolector ÷ viviendas ocupadas × 100",
      fuente="INEC, Censo 2022", ods=["11"], pg=["E3", "H1"]),
    I("VIV-04", "T-VIV", "Hogares en hacinamiento", "%", decimales=1, agregacion="ninguna", sentido="descendente",
      nivel="Provincia", formula="Hogares con más de 3 personas por dormitorio ÷ hogares × 100", fuente="INEC, ENEMDU (ficha SNP)",
      ods=["11"], pg=["H1"], notas="Estimación de encuesta: muestra provincial pequeña."),
    I("VIV-05", "T-VIV", "Déficit habitacional", "%", decimales=1, agregacion="ninguna", sentido="descendente", nivel="Provincia",
      formula="Ficha metodológica INEC (cualitativo y cuantitativo)", fuente="INEC, ENEMDU (ficha SNP)", ods=["11"], pg=["H1"],
      notas="Estimación de encuesta: muestra provincial pequeña."),
    I("VIV-06", "T-VIV", "Viviendas por material predominante", "%", decimales=1, agregacion="ninguna", periodicidad="Censal",
      nivel="Cantón", fuente="INEC, Censo 2022",
      formula="Viviendas por material predominante de las paredes exteriores ÷ viviendas particulares ocupadas × 100",
      ods=["11"], pg=["H1"], fase=2,
      notas=("Censo 2022, tabla de material de las paredes exteriores. El valor principal es el porcentaje de "
          "viviendas con paredes de hormigón, ladrillo o bloque; el material del techo no se publica.")),
    # ── Conectividad ──────────────────────────────────────────────────────
    I("CON-01", "T-CON", "Cobertura del servicio móvil avanzado", "km²", decimales=1, agregacion="ninguna", sentido="ascendente",
      nivel="Provincia", formula="Superficie cubierta por tecnología y operador", fuente="CNT", ods=["9"], pg=["H4"]),
    I("CON-02", "T-CON", "Madurez de ciudad inteligente", "%", decimales=1, agregacion="ninguna", sentido="ascendente",
      formula="Preguntas del cuestionario NMCIS respondidas afirmativamente ÷ preguntas × 100", fuente="MINTEL", ods=["11"], pg=["H4"]),
    I("CON-03", "T-CON", "Vehículos nuevos por combustible", "vehículos", periodicidad="Mensual",
      formula="Vehículos nuevos registrados por tipo de combustible", fuente="SRI, vehículos nuevos (códigos de cantón 420xx)",
      ods=["7", "11"], pg=["H2", "H3"], fase=2),
    I("CON-04", "T-CON", "Zarpes y arribos por capitanía", "permisos", nivel="Isla", formula="Zarpes y arribos emitidos",
      fuente="DIRNEA", ods=["14"], pg=["H2"], fase=2,
      notas=("Por fecha de emisión del permiso. Los archivos cortados en el límite de filas de Excel no se cargan;"
          " el de 2024 trae para Galápagos solo abril a diciembre.")),
    I("CON-05", "T-CON", "Certificados estatutarios de naves", "certificados", nivel="Isla",
      formula="Certificados emitidos por capitanía, tipo y uso de nave", fuente="DIRNEA", ods=["14"], pg=["H2"], fase=2),
    I("CON-06", "T-CON", "Red vial estatal", "km", decimales=1, agregacion="ninguna", nivel="Provincia",
      formula="Kilómetros por jerarquía y estado", fuente="MTOP", ods=["9"], pg=["H2"], fase=2),
    # ── Gobernanza ────────────────────────────────────────────────────────
    I("GOB-01", "T-GOB", "Índice de Capacidad Operativa municipal", "índice", decimales=2, agregacion="ninguna", sentido="ascendente",
      formula="Índice del CNC por GAD municipal", fuente="CNC", ods=["16"], pg=["G1"]),
    I("GOB-02", "T-GOB", "Cumplimiento de metas de los GAD", "%", decimales=1, agregacion="ninguna", sentido="ascendente",
      formula="Índice de cumplimiento de metas (ICM) de la SNP", fuente="SNP", ods=["16"], pg=["G1"],
      notas=("Galápagos no tiene GAD provincial: el valor de la provincia es el ICM del Consejo de Gobierno "
          "(CGREG), no un total.")),
    I("GOB-03", "T-GOB", "Convenios suscritos por el CGREG", "convenios", nivel="Isla",
      formula="Convenios por año, isla y sector", fuente="CGREG, registro de convenios", ods=["17"], pg=["G2"]),
    I("GOB-04", "T-GOB", "Consejos y juntas de protección de derechos", "organismos", nivel="Cantón",
      formula="Consejos y juntas cantonales existentes", fuente="CNII", ods=["16"], pg=["G3"]),
    I("GOB-05", "T-GOB", "Recaudación tributaria", "USD", decimales=0, periodicidad="Mensual",
      formula="Valor recaudado por cantón y grupo de impuesto", fuente="SRI, recaudación", ods=["17"], pg=["G1", "N1"]),
    I("GOB-06", "T-GOB", "Avance del Plan Galápagos 2030", "%", decimales=1, agregacion="ninguna", sentido="ascendente",
      periodicidad="Trimestral", nivel="Provincia", formula="Avance físico y presupuestario (módulo PG2030 del SIGTAR)",
      fuente="SIGTAR, módulo PG2030", ods=["17"], pg=["G1"], notas="Se lee en vivo del módulo PG2030; no requiere carga."),
    I("GOB-07", "T-GOB", "Organizaciones sociales registradas", "organizaciones", nivel="Provincia",
      formula="Organizaciones registradas en el SUIOS", fuente="SUIOS", ods=["16"], pg=["G3"], fase=2,
      notas=("El listado no trae fecha: se publica como corte. Las organizaciones sin cantón cuentan solo en el "
          "total provincial, así que los cantones no suman la provincia.")),
    # ── Educación ─────────────────────────────────────────────────────────
    I("EDU-01", "T-EDU", "Estudiantes matriculados", "estudiantes", periodicidad="Año lectivo", nivel="Parroquia",
      formula="Estudiantes al inicio del año lectivo", fuente="MINEDUC, registros administrativos AMIE", ods=["4"], pg=["C2"]),
    I("EDU-02", "T-EDU", "Instituciones educativas activas", "instituciones", periodicidad="Año lectivo", nivel="Parroquia",
      formula="Instituciones con estudiantes al inicio del año lectivo", fuente="MINEDUC, AMIE", ods=["4"], pg=["C2"]),
    I("EDU-03", "T-EDU", "Estudiantes por docente", "estudiantes por docente", decimales=1, agregacion="ninguna",
      sentido="descendente", periodicidad="Año lectivo", formula="Estudiantes ÷ docentes", fuente="MINEDUC, AMIE", ods=["4"], pg=["C2"]),
    I("EDU-04", "T-EDU", "Tasa bruta de matrícula", "%", decimales=1, agregacion="ninguna", sentido="ascendente", nivel="Provincia",
      formula="Ficha SNP (EGB y bachillerato)", fuente="SNP con datos AMIE", ods=["4"], pg=["C2"],
      notas=("El denominador de la ficha del SNP son niños de 5 a 14 años proyectados con el Censo 2010 (6.349 a "
          "6.596); el Censo 2022 cuenta 4.853, con lo que la tasa bruta de EGB rondaría el 103 %.")),
    I("EDU-05", "T-EDU", "Abandono escolar", "%", decimales=2, agregacion="ninguna", sentido="descendente",
      periodicidad="Año lectivo", formula="Estudiantes que abandonan ÷ estudiantes registrados al fin del año × 100",
      fuente="MINEDUC, AMIE fin de año", ods=["4"], pg=["C2"], fase=2),
    I("EDU-06", "T-EDU", "Resultados Ser Bachiller", "puntos", decimales=0, agregacion="ninguna", sentido="ascendente",
      formula="Puntaje promedio del examen (escala INEVAL)", fuente="INEVAL", ods=["4"], pg=["C2"], fase=2),
    I("EDU-07", "T-EDU", "Oferta de educación superior", "carreras", formula="Carreras vigentes en Galápagos",
      fuente="SENESCYT", ods=["4"], pg=["C2", "N3"]),
    # ── Salud ─────────────────────────────────────────────────────────────
    I("SAL-01", "T-SAL", "Tasa de mortalidad neonatal", "por mil nacidos vivos", decimales=1, agregacion="ninguna",
      sentido="descendente", nivel="Provincia", formula="Muertes neonatales ÷ nacidos vivos × 1.000", fuente="SNP con datos INEC",
      ods=["3"], pg=["C1"], sensible=True, notas=("Pocos casos al año: se publica también el promedio de 3 años. La ficha del SNP divide para "
          "nacimientos proyectados con el Censo 2010 (606, 605 y 604 en 2020–2022), no para los nacidos vivos "
          "registrados (407, 360 y 361): la tasa queda subestimada.")),
    I("SAL-02", "T-SAL", "Cobertura de vacunación", "%", decimales=1, agregacion="ninguna", sentido="ascendente", nivel="Provincia",
      formula="Dosis aplicadas ÷ población objetivo × 100 (SRP, rotavirus, neumococo)", fuente="SNP con datos MSP", ods=["3"], pg=["C1"],
      notas=("La población objetivo de la ficha del SNP (unos 650 niños) es una proyección del Censo 2010; con los"
          " nacidos vivos registrados la cobertura sería mucho mayor (cerca de 97 % en 2020).")),
    I("SAL-03", "T-SAL", "Camas hospitalarias por mil habitantes", "camas por mil habitantes", decimales=2, agregacion="ninguna",
      sentido="ascendente", formula="AUX-CAM ÷ POB-01 × 1.000", fuente="INEC, camas hospitalarias", ods=["3"], pg=["C1"]),
    I("SAL-04", "T-SAL", "Nacimientos en adolescentes de 15 a 19 años", "por mil mujeres de 15 a 19", decimales=1,
      agregacion="ninguna", sentido="descendente", nivel="Provincia", formula="Ficha SNP", fuente="SNP con datos INEC",
      ods=["3", "5"], pg=["C1"],
      notas="El denominador de la ficha del SNP son mujeres de 15 a 19 años proyectadas con el Censo 2010."),
    I("SAL-05", "T-SAL", "Defunciones por causa", "%", decimales=1, agregacion="ninguna", nivel="Provincia",
      formula="Defunciones por capítulo CIE-10 ÷ defunciones × 100", fuente="INEC, EDG", ods=["3"], pg=["C1"], sensible=True),
    I("SAL-06", "T-SAL", "Gestantes con alertas de desnutrición crónica infantil", "personas", periodicidad="Trimestral",
      formula="Mujeres gestantes con al menos una alerta de seguimiento (MSP–MIES)", fuente="STECSDI", ods=["2"], pg=["C1"], sensible=True,
      notas=("La base abierta de la STECSDI no incluye a los menores de 24 meses: el indicador cuenta solo "
          "gestantes. Un archivo sin trimestre se publica como total del año (una gestante con alertas en "
          "varios trimestres puede contarse más de una vez).")),
    I("SAL-07", "T-SAL", "Médicos y enfermeras por 10.000 habitantes", "por 10.000 habitantes", decimales=1,
      agregacion="ninguna", sentido="ascendente", formula="AUX-PRS ÷ POB-01 × 10.000", fuente="INEC, RAS", ods=["3"], pg=["C1"], fase=2,
      notas="El RAS del INEC cuenta médicos y enfermeras de los establecimientos de salud en equivalentes a jornada "
            "completa (6 horas = 0,75; 4 horas = 0,5)."),
    I("SAL-08", "T-SAL", "Egresos hospitalarios", "egresos", formula="Egresos por capítulo CIE-10", fuente="INEC, egresos hospitalarios",
      ods=["3"], pg=["C1"], fase=2, sensible=True),
    # ── Inclusión ─────────────────────────────────────────────────────────
    I("INC-01", "T-INC", "Personas con discapacidad registradas", "personas", nivel="Parroquia",
      formula="Personas registradas por tipo y grado de discapacidad", fuente="CONADIS / MSP", ods=["10"], pg=["C1"], sensible=True),
    I("INC-02", "T-INC", "Usuarios de servicios sociales MIES y MDH", "usuarios", periodicidad="Trimestral", nivel="Parroquia",
      formula="Usuarios atendidos por servicio", fuente="MIES, MDH", ods=["1", "10"], pg=["C1"]),
    I("INC-03", "T-INC", "Bono Joaquín Gallegos Lara", "personas", nivel="Provincia", formula="Personas beneficiarias",
      fuente="CONADIS", ods=["1"], pg=["C1"], sensible=True),
    I("INC-04", "T-INC", "Personas con discapacidad que reciben bonos o pensiones", "personas", periodicidad="Mensual",
      formula="Personas con discapacidad que cobran un bono o pensión, por tipo de transferencia", fuente="CONADIS / MIES", ods=["1"], pg=["C1"], fase=2,
      notas=("La base del CONADIS solo cubre a personas con discapacidad. El total de beneficiarios de bonos y "
          "pensiones requiere la base del MIES/MDH, que no publica cifras por provincia.")),
    I("INC-05", "T-INC", "Casos atendidos por la Secretaría de Derechos Humanos", "casos", periodicidad="Semestral",
      formula="Casos por tipo de vulneración", fuente="SDH", ods=["5", "16"], pg=["C1"], fase=2, sensible=True),
    I("INC-06", "T-INC", "Hogares en el Registro Social", "hogares", nivel="Parroquia", formula="Hogares por quintil de bienestar",
      fuente="Unidad del Registro Social", ods=["1"], pg=["C1"], fase=3,
      notas="Los archivos de datos abiertos están cortados en el límite de Excel y dejan fuera a Galápagos."),
    # ── Economía ──────────────────────────────────────────────────────────
    I("ECO-01", "T-ECO", "Ventas totales declaradas", "USD", periodicidad="Mensual",
      formula="Total de ventas declaradas por cantón y sector CIIU", fuente="SRI, ventas y compras", ods=["8"], pg=["N1"]),
    I("ECO-02", "T-ECO", "Establecimientos con RUC abiertos", "establecimientos", periodicidad="Corte", nivel="Parroquia",
      formula="Establecimientos en estado abierto por sección CIIU", fuente="SRI, RUC de Galápagos", ods=["8"], pg=["N1", "N2"]),
    I("ECO-03", "T-ECO", "Contribuyentes activos", "contribuyentes", periodicidad="Mensual", nivel="Parroquia",
      formula="Contribuyentes en estado activo", fuente="SRI, catastro de activos y RUC", ods=["8"], pg=["N1"]),
    I("ECO-04", "T-ECO", "Inscripciones y cierres de RUC", "contribuyentes", periodicidad="Mensual", nivel="Provincia",
      formula="Inscripciones y suspensiones (cierres) por mes", fuente="SRI, catastro", ods=["8"], pg=["N2"]),
    I("ECO-05", "T-ECO", "Volumen de crédito", "USD", periodicidad="Mensual", formula="Monto otorgado por subsistema y sector",
      fuente="Superintendencia de Bancos (SNP), CFN", ods=["8"], pg=["N1"]),
    I("ECO-06", "T-ECO", "Contratos laborales vigentes", "contratos", nivel="Provincia", formula="Contratos vigentes por tipo y actividad",
      fuente="MDT, Sistema Único de Trabajo", ods=["8"], pg=["N1"]),
    I("ECO-07", "T-ECO", "Empleo registrado", "plazas", nivel="Provincia", formula="Plazas de empleo registrado",
      fuente="INEC, REEM (paquete SNP)", ods=["8"], pg=["N1"]),
    I("ECO-08", "T-ECO", "Crédito agropecuario privado", "USD", formula="Monto de crédito agropecuario del sistema financiero privado",
      fuente="MAG (paquete SNP)", ods=["2"], pg=["N2"], fase=2,
      notas=("El paquete del SNP trae el crédito privado (coincide con los boletines semestrales del MAG); el "
          "crédito público de BanEcuador no está incluido.")),
    I("ECO-09", "T-ECO", "Mipymes y artesanos registrados", "unidades", nivel="Provincia", periodicidad="Trimestral",
      formula="Mipymes y artesanos registrados por categoría", fuente="MPCEIP", ods=["8"], pg=["N2"], fase=2),
    I("ECO-10", "T-ECO", "Precios de alimentos en Galápagos", "USD por kg", decimales=2, agregacion="ninguna",
      periodicidad="Mensual", formula="Precio promedio por producto", fuente="MAG, SIPA (paquete SNP)", ods=["2"], pg=["N1"], fase=2,
      notas="El MAG (SIPA) levanta precios en Galápagos solo en algunos meses (pollo y lácteos por cantón en febrero de "
            "2024; pollo en pie en enero de 2015). El valor provincial es el promedio simple de los cantones con precio."),
    # ── Turismo ───────────────────────────────────────────────────────────
    I("TUR-01", "T-TUR", "Visitantes a las áreas protegidas", "visitantes", periodicidad="Mensual", nivel="Isla",
      formula="Visitantes por procedencia y puerto de entrada", fuente="DPNG", ods=["8", "14"], pg=["N2", "E2"]),
    I("TUR-02", "T-TUR", "Ingresos con Tarjeta de Control de Tránsito", "ingresos", periodicidad="Mensual", nivel="Provincia",
      formula="TCT emitidas por categoría, procedencia y aeropuerto de origen", fuente="CGREG, registro TCT", ods=["8"], pg=["G1", "N2"]),
    I("TUR-03", "T-TUR", "Visitantes por residente", "visitantes por residente", decimales=1, agregacion="ninguna",
      nivel="Provincia", formula="TUR-01 anual ÷ POB-01", fuente="DPNG; INEC", ods=["12"], pg=["E2"]),
    I("TUR-04", "T-TUR", "Plazas de alojamiento registradas", "plazas", periodicidad="Corte", nivel="Parroquia",
      formula="Plazas de los establecimientos de alojamiento registrados", fuente="MPCEI (catastro turístico)", ods=["8"], pg=["N2"]),
    I("TUR-05", "T-TUR", "Empleo en alojamiento", "trabajadores", periodicidad="Corte", nivel="Parroquia",
      formula="Trabajadores declarados por los establecimientos de alojamiento", fuente="MPCEI (catastro turístico)",
      ods=["5", "8"], pg=["N2"]),
    I("TUR-06", "T-TUR", "Establecimientos turísticos registrados", "establecimientos", periodicidad="Corte", nivel="Parroquia",
      formula="Registros del catastro turístico por actividad", fuente="MINTUR / BanEcuador", ods=["8"], pg=["N2"]),
    I("TUR-07", "T-TUR", "Estadía de los visitantes", "días", decimales=1, agregacion="ninguna", periodicidad="Mensual",
      nivel="Provincia", formula="Mediana de (fecha de salida − fecha de entrada) de las TCT con ambas fechas válidas",
      fuente="CGREG, registro TCT", ods=["12"], pg=["N2", "E2"], fase=2),
    # ── Ambiente ──────────────────────────────────────────────────────────
    I("AMB-01", "A-CON", "Superficie bajo conservación", "ha", decimales=0, nivel="Cantón",
      formula="Hectáreas en el SNAP, sitios Ramsar y Reserva de Biósfera", fuente="MAATE", ods=["14", "15"], pg=["E1", "E2"]),
    I("AMB-02", "A-CON", "Proporción del territorio bajo conservación", "%", decimales=1, agregacion="ninguna", sentido="ascendente",
      formula="Superficie del SNAP ÷ superficie del cantón × 100", fuente="MAATE", ods=["15"], pg=["E2"]),
    I("BIO-01", "A-BIO", "Retenciones de productos en puerto", "retenciones", periodicidad="Mensual", nivel="Isla",
      formula="Retenciones por tipo de producto, origen y medio de transporte", fuente="ABG", ods=["15"], pg=["E1"],
      notas=("Los archivos abiertos de la ABG solo traen el puerto de Santa Cruz: se publican el cantón y la isla,"
          " no un total de Galápagos.")),
    I("BIO-02", "A-BIO", "Ingreso de plaguicidas", "registros de ingreso", periodicidad="Mensual",
      formula="Registros de ingreso por categoría toxicológica", fuente="ABG", ods=["12", "15"], pg=["E1", "E3"]),
    I("BIO-03", "A-BIO", "Inspecciones de casco a embarcaciones", "inspecciones", periodicidad="Mensual", nivel="Isla",
      formula="Inspecciones por resultado", fuente="ABG", ods=["14"], pg=["E1"]),
    I("BIO-04", "A-BIO", "Caracol gigante africano retirado", "individuos", periodicidad="Mensual", nivel="Parroquia",
      formula="Individuos retirados por estadio", fuente="ABG", ods=["15"], pg=["E1"]),
    I("BIO-05", "A-BIO", "Perros y gatos esterilizados", "animales", periodicidad="Mensual", nivel="Parroquia",
      formula="Animales esterilizados por especie", fuente="ABG", ods=["15"], pg=["E1"]),
    I("BIO-06", "A-BIO", "Perros vacunados", "perros", periodicidad="Mensual", nivel="Parroquia",
      formula="Perros con primera dosis de vacuna quíntuple", fuente="ABG", ods=["15"], pg=["E1"]),
    I("BIO-07", "A-BIO", "Granjas avícolas certificadas", "granjas", periodicidad="Corte", nivel="Parroquia",
      formula="Granjas certificadas y su capacidad", fuente="ABG", ods=["2"], pg=["E1", "N2"]),
    I("CLI-01", "A-CLI", "Precipitación mensual", "mm", decimales=1, agregacion="ninguna", periodicidad="Mensual", nivel="Estación",
      formula="Precipitación total del mes por estación", fuente="INAMHI", ods=["13"], pg=["E1"]),
    I("CLI-02", "A-CLI", "Temperatura media mensual", "°C", decimales=1, agregacion="ninguna", periodicidad="Mensual",
      nivel="Estación", formula="Temperatura media del mes por estación", fuente="INAMHI", ods=["13"], pg=["E1"]),
    I("CLI-03", "A-CLI", "Altura de marea predicha", "cm", decimales=0, agregacion="ninguna", periodicidad="Diaria", nivel="Puerto",
      formula="Máxima y mínima del día de la predicción horaria", fuente="INOCAR", ods=["13", "14"], pg=["E1"]),
    I("ENE-01", "A-ENE", "Generación de energía renovable", "%", decimales=1, agregacion="ninguna", sentido="ascendente",
      periodicidad="Mensual", nivel="Isla", formula="MWh renovables ÷ MWh generados × 100", fuente="Elecgalápagos, ARCERNNR",
      ods=["7"], pg=["H3"], fase=3,
      notas=("Energía bruta de las centrales de los sistemas no incorporados de Galápagos según los reportes de ARCONEL: "
             "térmicas de CELEC EP Termopichincha y solares y eólicas de la Empresa Eléctrica Galápagos. Baltra cuenta "
             "en el sistema de Santa Cruz.")),
    I("ENE-02", "A-ENE", "Consumo eléctrico por cliente", "kWh por cliente", decimales=1, agregacion="ninguna",
      periodicidad="Mensual", formula="kWh facturados ÷ clientes", fuente="Elecgalápagos", ods=["7"], pg=["H3"], fase=3,
      notas=("Energía facturada a los clientes regulados en el mes dividida para los clientes facturados, por parroquia "
             "(reporte de ARCONEL). El total incluye el alumbrado público, que no se muestra como categoría. Entre 2022 y "
             "2023 la energía facturada sube de unos 53 a 74 GWh al año y la generada en las islas sube en la misma "
             "proporción: el salto está en los dos reportes de ARCONEL, no es un error de carga.")),
    I("ENE-03", "A-ENE", "Combustibles despachados", "galones", periodicidad="Mensual", nivel="Isla",
      formula="Galones de gasolina y diésel despachados a la provincia, por producto",
      fuente="EP Petroecuador (despachos del terminal de Baltra); Balance Energético Nacional", ods=["7", "13"], pg=["H3"], fase=3,
      notas=("No hay un archivo descargable: las cifras se transcriben a la plantilla estándar desde el reporte mensual de "
             "EP Petroecuador «Despachos mensuales por terminal y producto» (terminal de Baltra, que abastece a todas las "
             "islas) y, para los años cerrados, desde el Balance Energético Nacional (tabla 4.27, barriles × 42). El total "
             "son las gasolinas y el diésel, incluido el de generación eléctrica; la aviación (Jet A-1, Avgas) va aparte, "
             "fuera del total. Solo hay dato provincial.")),
    I("AGU-01", "A-ENE", "Agua facturada", "m³", periodicidad="Anual",
      formula="Volumen facturado promedio al mes que declara el GAD × 12 (medido + estimado + facturado a otros prestadores)",
      fuente="INEC, encuesta a los GAD municipales (agua potable)", ods=["6"], pg=["C1", "H1"], fase=3,
      notas=("Lo declara cada GAD municipal en la encuesta anual del INEC. Los volúmenes de 100 m³ al mes o menos para "
             "todo el cantón (el consumo de un usuario escrito en la casilla del volumen) y los estimados idénticos al "
             "medido (la misma cifra copiada) no se suman. Santa Cruz declara en 2024 las mismas cifras que en 2023.")),
    I("AGU-02", "A-ENE", "Autorizaciones de uso de agua", "autorizaciones",
      formula="Fuentes de agua cruda del sistema municipal de agua potable con autorización de caudal",
      fuente="INEC, encuesta a los GAD municipales (agua potable)", ods=["6"], pg=["E1"], fase=3,
      notas=("El registro de autorizaciones del recurso hídrico del MAATE (datos abiertos 2020 y 2022) no trae ninguna "
             "en Galápagos. Se usa la pregunta de la encuesta del INEC a los GAD (desde 2021): cuántas fuentes de agua "
             "cruda del sistema de agua potable tienen autorización de caudal. Solo cubre las captaciones municipales, "
             "no otros usos del agua. La categoría «Sin autorización de caudal» cuenta las que no la tienen y no suma "
             "al total.")),
    I("RES-01", "A-ENE", "Residuos sólidos recolectados", "t", decimales=1, periodicidad="Anual",
      formula="Toneladas recolectadas al día que declara el GAD × días del año, por tipo (orgánicos, inorgánicos)",
      fuente="INEC, encuesta a los GAD municipales (residuos sólidos)", ods=["12"], pg=["E3"], fase=3,
      notas=("Lo declara cada GAD municipal en la encuesta anual del INEC. Isabela no declaró en 2019 y 2020 (esos años "
             "no tienen total provincial) y en 2022–2024 no separa todo lo recolectado: la diferencia va a «Sin clasificar».")),
    # ── Riesgos ───────────────────────────────────────────────────────────
    I("RIE-01", "R-EME", "Incidentes atendidos por el ECU 911", "incidentes", periodicidad="Mensual", nivel="Parroquia",
      formula="Incidentes por servicio y subtipo", fuente="ECU 911", ods=["11"], pg=["H1"]),
    I("RIE-02", "R-EME", "Incidentes ECU 911 por mil habitantes", "por mil habitantes", decimales=1, agregacion="ninguna",
      periodicidad="Mensual", formula="RIE-01 ÷ POB-01 × 1.000", fuente="ECU 911; INEC", ods=["11"], pg=["H1"]),
    I("RIE-03", "R-EME", "Comités comunitarios de gestión de riesgos", "comités", nivel="Parroquia", formula="Comités conformados",
      fuente="SNGR", ods=["11", "13"], pg=["H1"], fase=3),
    I("RIE-04", "R-EME", "Población expuesta a amenazas", "personas", nivel="Parroquia",
      formula="Residentes en zonas de amenaza (tsunami, volcánica, inundación)", fuente="SNGR; capas del geoportal",
      ods=["11", "13"], pg=["H1"], fase=3),
    I("SEG-01", "R-SEG", "Tasa de homicidios intencionales", "por 100.000 habitantes", decimales=1, agregacion="ninguna",
      sentido="descendente", formula="AUX-HOM ÷ POB-01 × 100.000", fuente="Ministerio del Interior; INEC", ods=["16"], pg=["C1"],
      sensible=True),
    I("SEG-02", "R-SEG", "Personas detenidas y aprehendidas", "personas", periodicidad="Mensual",
      formula="Personas detenidas o aprehendidas por tipo de infracción", fuente="Ministerio del Interior", ods=["16"], pg=["C1"], sensible=True),
    I("SEG-03", "R-SEG", "Personas desaparecidas", "personas", periodicidad="Mensual", formula="Denuncias de desaparición",
      fuente="Ministerio del Interior", ods=["16"], pg=["C1"], sensible=True),
    I("SEG-04", "R-SEG", "Femicidios", "casos", nivel="Provincia", formula="Femicidios registrados", fuente="SNP con datos de seguridad",
      ods=["5", "16"], pg=["C1"], sensible=True),
    I("SEG-05", "R-SEG", "Siniestros de tránsito", "siniestros", periodicidad="Mensual", formula="Siniestros y fallecidos",
      fuente="ECU 911", ods=["3", "11"], pg=["H2"], fase=3,
      notas="Cuenta los incidentes de tránsito coordinados por el ECU 911 (choques, atropellos, volcamientos, estrellamientos "
            "y otros), no el registro de siniestros de la ANT. Un mismo siniestro que reportan varios servicios (tránsito y "
            "ambulancia) puede contarse más de una vez."),
    I("SEG-06", "R-SEG", "Emergencias marítimas", "eventos", periodicidad="Mensual", nivel="Isla", formula="Rescates y emergencias en el mar",
      fuente="ECU 911 (Armada)", ods=["14"], pg=["H2"], fase=3,
      notas="Cuenta los incidentes de la Armada en espacios acuáticos coordinados por el ECU 911, sin los controles de "
            "embarcaciones. «Espacios acuáticos» es una categoría general del ECU 911 que puede incluir actividades que no "
            "son emergencias; desde 2025 el ECU 911 la separa en subtipos (búsqueda y rescate, embarcaciones extraviadas, "
            "accidentes), por eso la serie baja en 2025–2026."),
    # ── Auxiliares: conteos que alimentan tasas ───────────────────────────
    I("AUX-NAC", "T-POB", "Nacidos vivos (madre residente)", "nacidos vivos", tipo="auxiliar", fuente="INEC, ENV", sensible=True),
    I("AUX-DEF", "T-POB", "Defunciones de residentes", "defunciones", tipo="auxiliar", fuente="INEC, EDG", sensible=True,
      notas=("La provincia cuenta a los residentes de Galápagos. Cuando la base no trae el cantón de residencia, "
          "el cantón es el del lugar de fallecimiento: quien falleció fuera de las islas no cuenta en ningún "
          "cantón.")),
    I("AUX-MAT", "T-POB", "Matrimonios de residentes", "matrimonios", tipo="auxiliar", fuente="INEC, EMA",
      definicion=("Matrimonios inscritos en el año cuyo contrayente hombre reside en Galápagos (criterio de la serie "
          "por residencia del INEC). Las parejas de fuera que se casan en Galápagos no cuentan.")),
    I("AUX-DIV", "T-POB", "Divorcios de residentes", "divorcios", tipo="auxiliar", fuente="INEC, EDV",
      definicion=("Divorcios inscritos en el año cuyo divorciado hombre reside en Galápagos (criterio de la serie por "
          "residencia del INEC).")),
    I("AUX-CAM", "T-SAL", "Camas hospitalarias disponibles", "camas", tipo="auxiliar", fuente="INEC, camas hospitalarias"),
    I("AUX-PRS", "T-SAL", "Médicos y enfermeras", "profesionales", tipo="auxiliar", fuente="INEC, RAS", fase=2),
    I("AUX-HOM", "R-SEG", "Homicidios intencionales", "víctimas", tipo="auxiliar", fuente="Ministerio del Interior", sensible=True),
    I("AUX-SUP", "A-CON", "Superficie del territorio", "ha", decimales=0, tipo="auxiliar", fuente="MAATE, superficie DPA"),
]

INDICE = {i["codigo"]: i for i in INDICADORES}


def catalogo_basico() -> dict:
    """{codigo: {sensible, agregacion, decimales, unidad, tipo}} para el ETL."""
    return {c: {k: i[k] for k in ("sensible", "agregacion", "decimales", "unidad", "tipo", "nombre")} for c, i in INDICE.items()}
