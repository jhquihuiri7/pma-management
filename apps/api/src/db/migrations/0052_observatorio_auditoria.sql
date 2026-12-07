-- Observatorio Territorial: correcciones de la auditoría de 2026-12 (vista de vigentes y fichas).
-- Las fichas solo cambian si siguen con el texto original del catálogo: una ficha que un
-- administrador ya editó se respeta.
-- E-08: dentro de una misma fuente gana la base más actual (la que llega más lejos en el
-- tiempo), no la carga publicada al último. Cada carga recibe una «vigencia»: la publicación
-- más reciente entre las cargas de su fuente que no llegan más lejos que ella. Así una base
-- consolidada (ENV 2020-2024) no queda tapada por un archivo anual viejo publicado minutos
-- después (AUX-NAC 2021 = 360 en vez de 361), ni el corte nuevo de vehículos por el anterior.
-- Entre fuentes distintas sigue ganando la publicación más reciente. Un valor 'aceptable'
-- nunca tapa a uno completo de otra carga.
CREATE OR REPLACE VIEW "obs_valores_vigentes" AS
WITH "cargas" AS (
  SELECT c."id", c."fuente_codigo", c."publicada_en", c."periodo_hasta",
         MAX(c."publicada_en") OVER (PARTITION BY c."fuente_codigo" ORDER BY c."periodo_hasta" NULLS FIRST
                                     RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS "vigencia"
  FROM "obs_cargas" c
  WHERE c."estado" = 'publicada'
)
SELECT DISTINCT ON (v."indicador_codigo", v."territorio_codigo", v."periodo_tipo", v."periodo_inicio", v."periodo_fin", v."clave")
  v."id", v."carga_id", v."indicador_codigo", v."territorio_codigo", v."periodo_tipo",
  v."periodo_inicio", v."periodo_fin", v."periodo_etiqueta", v."desagregacion", v."clave",
  v."valor", v."numerador", v."denominador", v."n_casos", v."calidad", v."nota",
  c."fuente_codigo", c."publicada_en"
FROM "obs_valores" v
JOIN "cargas" c ON c."id" = v."carga_id"
ORDER BY v."indicador_codigo", v."territorio_codigo", v."periodo_tipo", v."periodo_inicio", v."periodo_fin", v."clave",
  CASE WHEN v."calidad" = 'aceptable' THEN 1 ELSE 0 END, c."vigencia" DESC, c."periodo_hasta" DESC NULLS LAST,
  c."publicada_en" DESC, v."id" DESC;
--> statement-breakpoint
-- Fichas que no coincidían con el cálculo (E-16, E-17, E-18, M-01, M-03, M-06, M-10, M-13, M-14)
-- y la serie de crédito agropecuario, que es solo crédito privado.
UPDATE "obs_indicadores" SET "formula" = 'Viviendas por material predominante de las paredes exteriores ÷ viviendas particulares ocupadas × 100', "actualizado_en" = now()
  WHERE "codigo" = 'VIV-06' AND "formula" = 'Viviendas por material del techo ÷ viviendas ocupadas × 100';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'Censo 2022, tabla de material de las paredes exteriores. El valor principal es el porcentaje de viviendas con paredes de hormigón, ladrillo o bloque; el material del techo no se publica.', "actualizado_en" = now()
  WHERE "codigo" = 'VIV-06' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "nombre" = 'Gestantes con alertas de desnutrición crónica infantil', "actualizado_en" = now()
  WHERE "codigo" = 'SAL-06' AND "nombre" = 'Alertas de desnutrición crónica infantil';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "formula" = 'Mujeres gestantes con al menos una alerta de seguimiento (MSP–MIES)', "actualizado_en" = now()
  WHERE "codigo" = 'SAL-06' AND "formula" = 'Gestantes y menores de 24 meses con al menos una alerta';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'La base abierta de la STECSDI no incluye a los menores de 24 meses: el indicador cuenta solo gestantes. Un archivo sin trimestre se publica como total del año (una gestante con alertas en varios trimestres puede contarse más de una vez).', "actualizado_en" = now()
  WHERE "codigo" = 'SAL-06' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "nombre" = 'Matrimonios de residentes', "actualizado_en" = now()
  WHERE "codigo" = 'AUX-MAT' AND "nombre" = 'Matrimonios inscritos (residentes)';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "definicion" = 'Matrimonios inscritos en el año cuyo contrayente hombre reside en Galápagos (criterio de la serie por residencia del INEC). Las parejas de fuera que se casan en Galápagos no cuentan.', "actualizado_en" = now()
  WHERE "codigo" = 'AUX-MAT' AND "definicion" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "nombre" = 'Divorcios de residentes', "actualizado_en" = now()
  WHERE "codigo" = 'AUX-DIV' AND "nombre" = 'Divorcios inscritos (residentes)';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "definicion" = 'Divorcios inscritos en el año cuyo divorciado hombre reside en Galápagos (criterio de la serie por residencia del INEC).', "actualizado_en" = now()
  WHERE "codigo" = 'AUX-DIV' AND "definicion" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "definicion" = 'Matrimonios y divorcios de residentes (residencia habitual del contrayente hombre, como el INEC) por cada mil habitantes.', "actualizado_en" = now()
  WHERE "codigo" = 'POB-06' AND "definicion" = 'Matrimonios y divorcios inscritos de personas residentes por cada mil habitantes.';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'El INEC expresa la tasa de divorcios por 10.000 habitantes: para comparar, multiplique la del observatorio por 10.', "actualizado_en" = now()
  WHERE "codigo" = 'POB-06' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'La provincia cuenta a los residentes de Galápagos. Cuando la base no trae el cantón de residencia, el cantón es el del lugar de fallecimiento: quien falleció fuera de las islas no cuenta en ningún cantón.', "actualizado_en" = now()
  WHERE "codigo" = 'AUX-DEF' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'Galápagos no tiene GAD provincial: el valor de la provincia es el ICM del Consejo de Gobierno (CGREG), no un total.', "actualizado_en" = now()
  WHERE "codigo" = 'GOB-02' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'El listado no trae fecha: se publica como corte. Las organizaciones sin cantón cuentan solo en el total provincial, así que los cantones no suman la provincia.', "actualizado_en" = now()
  WHERE "codigo" = 'GOB-07' AND "notas_calidad" = 'El listado no trae fecha ni cantón: se publica como corte provincial.';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'Por fecha de emisión del permiso. Los archivos cortados en el límite de filas de Excel no se cargan; el de 2024 trae para Galápagos solo abril a diciembre.', "actualizado_en" = now()
  WHERE "codigo" = 'CON-04' AND "notas_calidad" = 'El conjunto de datos abiertos no trae fecha y está cortado en 65.535 filas: se publica como corte, no como serie.';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "nombre" = 'Personas con discapacidad que reciben bonos o pensiones', "actualizado_en" = now()
  WHERE "codigo" = 'INC-04' AND "nombre" = 'Beneficiarios de bonos y pensiones';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "formula" = 'Personas con discapacidad que cobran un bono o pensión, por tipo de transferencia', "actualizado_en" = now()
  WHERE "codigo" = 'INC-04' AND "formula" = 'Personas que cobran cada bono o pensión';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "fuente_texto" = 'CONADIS / MIES', "actualizado_en" = now()
  WHERE "codigo" = 'INC-04' AND "fuente_texto" = 'MIES, MDH';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'La base del CONADIS solo cubre a personas con discapacidad. El total de beneficiarios de bonos y pensiones requiere la base del MIES/MDH, que no publica cifras por provincia.', "actualizado_en" = now()
  WHERE "codigo" = 'INC-04' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "nombre" = 'Crédito agropecuario privado', "actualizado_en" = now()
  WHERE "codigo" = 'ECO-08' AND "nombre" = 'Crédito agropecuario';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "formula" = 'Monto de crédito agropecuario del sistema financiero privado', "actualizado_en" = now()
  WHERE "codigo" = 'ECO-08' AND "formula" = 'Monto de crédito agropecuario público y privado';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'El paquete del SNP trae el crédito privado (coincide con los boletines semestrales del MAG); el crédito público de BanEcuador no está incluido.', "actualizado_en" = now()
  WHERE "codigo" = 'ECO-08' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'Los archivos abiertos de la ABG solo traen el puerto de Santa Cruz: se publican el cantón y la isla, no un total de Galápagos.', "actualizado_en" = now()
  WHERE "codigo" = 'BIO-01' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'Pocos casos al año: se publica también el promedio de 3 años. La ficha del SNP divide para nacimientos proyectados con el Censo 2010 (606, 605 y 604 en 2020–2022), no para los nacidos vivos registrados (407, 360 y 361): la tasa queda subestimada.', "actualizado_en" = now()
  WHERE "codigo" = 'SAL-01' AND "notas_calidad" = 'Pocos casos al año: se publica también el promedio de 3 años.';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'La población objetivo de la ficha del SNP (unos 650 niños) es una proyección del Censo 2010; con los nacidos vivos registrados la cobertura sería mucho mayor (cerca de 97 % en 2020).', "actualizado_en" = now()
  WHERE "codigo" = 'SAL-02' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'El denominador de la ficha del SNP son mujeres de 15 a 19 años proyectadas con el Censo 2010.', "actualizado_en" = now()
  WHERE "codigo" = 'SAL-04' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'El denominador de la ficha del SNP son niños de 5 a 14 años proyectados con el Censo 2010 (6.349 a 6.596); el Censo 2022 cuenta 4.853, con lo que la tasa bruta de EGB rondaría el 103 %.', "actualizado_en" = now()
  WHERE "codigo" = 'EDU-04' AND "notas_calidad" = '';
--> statement-breakpoint
-- Indicadores que no tenían datos en el portal: fichas de las fuentes que ahora los calculan.
UPDATE "obs_indicadores" SET "notas_calidad" = 'Cuenta los incidentes de tránsito coordinados por el ECU 911 (choques, atropellos, volcamientos, estrellamientos y otros), no el registro de siniestros de la ANT. Un mismo siniestro que reportan varios servicios (tránsito y ambulancia) puede contarse más de una vez.', "actualizado_en" = now()
  WHERE "codigo" = 'SEG-05' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "fuente_texto" = 'ECU 911', "actualizado_en" = now()
  WHERE "codigo" = 'SEG-05' AND "fuente_texto" = 'ANT, ECU 911';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'Cuenta los incidentes de la Armada en espacios acuáticos coordinados por el ECU 911, sin los controles de embarcaciones. «Espacios acuáticos» es una categoría general del ECU 911 que puede incluir actividades que no son emergencias; desde 2025 el ECU 911 la separa en subtipos (búsqueda y rescate, embarcaciones extraviadas, accidentes), por eso la serie baja en 2025–2026.', "actualizado_en" = now()
  WHERE "codigo" = 'SEG-06' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "fuente_texto" = 'ECU 911 (Armada)', "actualizado_en" = now()
  WHERE "codigo" = 'SEG-06' AND "fuente_texto" = 'DIRNEA, Armada';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'El MAG (SIPA) levanta precios en Galápagos solo en algunos meses (pollo y lácteos por cantón en febrero de 2024; pollo en pie en enero de 2015). El valor provincial es el promedio simple de los cantones con precio.', "actualizado_en" = now()
  WHERE "codigo" = 'ECO-10' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'El RAS del INEC cuenta médicos y enfermeras de los establecimientos de salud en equivalentes a jornada completa (6 horas = 0,75; 4 horas = 0,5).', "actualizado_en" = now()
  WHERE "codigo" = 'SAL-07' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "periodicidad" = 'Anual', "actualizado_en" = now()
  WHERE "codigo" = 'AGU-01' AND "periodicidad" = 'Mensual';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "formula" = 'Volumen facturado promedio al mes que declara el GAD × 12 (medido + estimado + facturado a otros prestadores)', "actualizado_en" = now()
  WHERE "codigo" = 'AGU-01' AND "formula" = 'Metros cúbicos facturados por el GAD';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "fuente_texto" = 'INEC, encuesta a los GAD municipales (agua potable)', "actualizado_en" = now()
  WHERE "codigo" = 'AGU-01' AND "fuente_texto" = 'GAD municipales';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'Lo declara cada GAD municipal en la encuesta anual del INEC. Los volúmenes de 100 m³ al mes o menos para todo el cantón (el consumo de un usuario escrito en la casilla del volumen) y los estimados idénticos al medido (la misma cifra copiada) no se suman. Santa Cruz declara en 2024 las mismas cifras que en 2023.', "actualizado_en" = now()
  WHERE "codigo" = 'AGU-01' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "periodicidad" = 'Anual', "actualizado_en" = now()
  WHERE "codigo" = 'RES-01' AND "periodicidad" = 'Mensual';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "formula" = 'Toneladas recolectadas al día que declara el GAD × días del año, por tipo (orgánicos, inorgánicos)', "actualizado_en" = now()
  WHERE "codigo" = 'RES-01' AND "formula" = 'Toneladas recolectadas por tipo (reciclable, orgánico, rechazo)';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "fuente_texto" = 'INEC, encuesta a los GAD municipales (residuos sólidos)', "actualizado_en" = now()
  WHERE "codigo" = 'RES-01' AND "fuente_texto" = 'GAD municipales';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'Lo declara cada GAD municipal en la encuesta anual del INEC. Isabela no declaró en 2019 y 2020 (esos años no tienen total provincial) y en 2022–2024 no separa todo lo recolectado: la diferencia va a «Sin clasificar».', "actualizado_en" = now()
  WHERE "codigo" = 'RES-01' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'Energía bruta de las centrales de los sistemas no incorporados de Galápagos según los reportes de ARCONEL: térmicas de CELEC EP Termopichincha y solares y eólicas de la Empresa Eléctrica Galápagos. Baltra cuenta en el sistema de Santa Cruz.', "actualizado_en" = now()
  WHERE "codigo" = 'ENE-01' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'Energía facturada a los clientes regulados en el mes dividida para los clientes facturados, por parroquia (reporte de ARCONEL). El total incluye el alumbrado público, que no se muestra como categoría. Entre 2022 y 2023 la energía facturada sube de unos 53 a 74 GWh al año y la generada en las islas sube en la misma proporción: el salto está en los dos reportes de ARCONEL, no es un error de carga.', "actualizado_en" = now()
  WHERE "codigo" = 'ENE-02' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "formula" = 'Galones de gasolina y diésel despachados a la provincia, por producto', "actualizado_en" = now()
  WHERE "codigo" = 'ENE-03' AND "formula" = 'Galones despachados por tipo de combustible';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "fuente_texto" = 'EP Petroecuador (despachos del terminal de Baltra); Balance Energético Nacional', "actualizado_en" = now()
  WHERE "codigo" = 'ENE-03' AND "fuente_texto" = 'ARCERNNR, EP Petroecuador';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'No hay un archivo descargable: las cifras se transcriben a la plantilla estándar desde el reporte mensual de EP Petroecuador «Despachos mensuales por terminal y producto» (terminal de Baltra, que abastece a todas las islas) y, para los años cerrados, desde el Balance Energético Nacional (tabla 4.27, barriles × 42). El total son las gasolinas y el diésel, incluido el de generación eléctrica; la aviación (Jet A-1, Avgas) va aparte, fuera del total. Solo hay dato provincial.', "actualizado_en" = now()
  WHERE "codigo" = 'ENE-03' AND "notas_calidad" = '';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "formula" = 'Fuentes de agua cruda del sistema municipal de agua potable con autorización de caudal', "actualizado_en" = now()
  WHERE "codigo" = 'AGU-02' AND "formula" = 'Autorizaciones vigentes';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "fuente_texto" = 'INEC, encuesta a los GAD municipales (agua potable)', "actualizado_en" = now()
  WHERE "codigo" = 'AGU-02' AND "fuente_texto" = 'MAATE';
--> statement-breakpoint
UPDATE "obs_indicadores" SET "notas_calidad" = 'El registro de autorizaciones del recurso hídrico del MAATE (datos abiertos 2020 y 2022) no trae ninguna en Galápagos. Se usa la pregunta de la encuesta del INEC a los GAD (desde 2021): cuántas fuentes de agua cruda del sistema de agua potable tienen autorización de caudal. Solo cubre las captaciones municipales, no otros usos del agua. La categoría «Sin autorización de caudal» cuenta las que no la tienen y no suma al total.', "actualizado_en" = now()
  WHERE "codigo" = 'AGU-02' AND "notas_calidad" = '';
