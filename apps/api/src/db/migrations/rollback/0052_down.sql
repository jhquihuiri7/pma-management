-- Rollback of 0052_observatorio_auditoria.sql — Observatorio Territorial.
--
-- NOT run by the migration runner. Restores the previous obs_valores_vigentes view (latest
-- publication wins) and the previous ficha texts, only where they still hold the 0052 text.
-- Run it inside a single transaction.
CREATE OR REPLACE VIEW "obs_valores_vigentes" AS
SELECT DISTINCT ON (v."indicador_codigo", v."territorio_codigo", v."periodo_tipo", v."periodo_inicio", v."periodo_fin", v."clave")
  v."id", v."carga_id", v."indicador_codigo", v."territorio_codigo", v."periodo_tipo",
  v."periodo_inicio", v."periodo_fin", v."periodo_etiqueta", v."desagregacion", v."clave",
  v."valor", v."numerador", v."denominador", v."n_casos", v."calidad", v."nota",
  c."fuente_codigo", c."publicada_en"
FROM "obs_valores" v
JOIN "obs_cargas" c ON c."id" = v."carga_id"
WHERE c."estado" = 'publicada'
ORDER BY v."indicador_codigo", v."territorio_codigo", v."periodo_tipo", v."periodo_inicio", v."periodo_fin", v."clave",
  CASE WHEN v."calidad" = 'aceptable' THEN 1 ELSE 0 END, c."publicada_en" DESC, v."id" DESC;
UPDATE "obs_indicadores" SET "formula" = 'Viviendas por material del techo ÷ viviendas ocupadas × 100', "actualizado_en" = now()
  WHERE "codigo" = 'VIV-06' AND "formula" = 'Viviendas por material predominante de las paredes exteriores ÷ viviendas particulares ocupadas × 100';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'VIV-06' AND "notas_calidad" = 'Censo 2022, tabla de material de las paredes exteriores. El valor principal es el porcentaje de viviendas con paredes de hormigón, ladrillo o bloque; el material del techo no se publica.';
UPDATE "obs_indicadores" SET "nombre" = 'Alertas de desnutrición crónica infantil', "actualizado_en" = now()
  WHERE "codigo" = 'SAL-06' AND "nombre" = 'Gestantes con alertas de desnutrición crónica infantil';
UPDATE "obs_indicadores" SET "formula" = 'Gestantes y menores de 24 meses con al menos una alerta', "actualizado_en" = now()
  WHERE "codigo" = 'SAL-06' AND "formula" = 'Mujeres gestantes con al menos una alerta de seguimiento (MSP–MIES)';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'SAL-06' AND "notas_calidad" = 'La base abierta de la STECSDI no incluye a los menores de 24 meses: el indicador cuenta solo gestantes. Un archivo sin trimestre se publica como total del año (una gestante con alertas en varios trimestres puede contarse más de una vez).';
UPDATE "obs_indicadores" SET "nombre" = 'Matrimonios inscritos (residentes)', "actualizado_en" = now()
  WHERE "codigo" = 'AUX-MAT' AND "nombre" = 'Matrimonios de residentes';
UPDATE "obs_indicadores" SET "definicion" = '', "actualizado_en" = now()
  WHERE "codigo" = 'AUX-MAT' AND "definicion" = 'Matrimonios inscritos en el año cuyo contrayente hombre reside en Galápagos (criterio de la serie por residencia del INEC). Las parejas de fuera que se casan en Galápagos no cuentan.';
UPDATE "obs_indicadores" SET "nombre" = 'Divorcios inscritos (residentes)', "actualizado_en" = now()
  WHERE "codigo" = 'AUX-DIV' AND "nombre" = 'Divorcios de residentes';
UPDATE "obs_indicadores" SET "definicion" = '', "actualizado_en" = now()
  WHERE "codigo" = 'AUX-DIV' AND "definicion" = 'Divorcios inscritos en el año cuyo divorciado hombre reside en Galápagos (criterio de la serie por residencia del INEC).';
UPDATE "obs_indicadores" SET "definicion" = 'Matrimonios y divorcios inscritos de personas residentes por cada mil habitantes.', "actualizado_en" = now()
  WHERE "codigo" = 'POB-06' AND "definicion" = 'Matrimonios y divorcios de residentes (residencia habitual del contrayente hombre, como el INEC) por cada mil habitantes.';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'POB-06' AND "notas_calidad" = 'El INEC expresa la tasa de divorcios por 10.000 habitantes: para comparar, multiplique la del observatorio por 10.';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'AUX-DEF' AND "notas_calidad" = 'La provincia cuenta a los residentes de Galápagos. Cuando la base no trae el cantón de residencia, el cantón es el del lugar de fallecimiento: quien falleció fuera de las islas no cuenta en ningún cantón.';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'GOB-02' AND "notas_calidad" = 'Galápagos no tiene GAD provincial: el valor de la provincia es el ICM del Consejo de Gobierno (CGREG), no un total.';
UPDATE "obs_indicadores" SET "notas_calidad" = 'El listado no trae fecha ni cantón: se publica como corte provincial.', "actualizado_en" = now()
  WHERE "codigo" = 'GOB-07' AND "notas_calidad" = 'El listado no trae fecha: se publica como corte. Las organizaciones sin cantón cuentan solo en el total provincial, así que los cantones no suman la provincia.';
UPDATE "obs_indicadores" SET "notas_calidad" = 'El conjunto de datos abiertos no trae fecha y está cortado en 65.535 filas: se publica como corte, no como serie.', "actualizado_en" = now()
  WHERE "codigo" = 'CON-04' AND "notas_calidad" = 'Por fecha de emisión del permiso. Los archivos cortados en el límite de filas de Excel no se cargan; el de 2024 trae para Galápagos solo abril a diciembre.';
UPDATE "obs_indicadores" SET "nombre" = 'Beneficiarios de bonos y pensiones', "actualizado_en" = now()
  WHERE "codigo" = 'INC-04' AND "nombre" = 'Personas con discapacidad que reciben bonos o pensiones';
UPDATE "obs_indicadores" SET "formula" = 'Personas que cobran cada bono o pensión', "actualizado_en" = now()
  WHERE "codigo" = 'INC-04' AND "formula" = 'Personas con discapacidad que cobran un bono o pensión, por tipo de transferencia';
UPDATE "obs_indicadores" SET "fuente_texto" = 'MIES, MDH', "actualizado_en" = now()
  WHERE "codigo" = 'INC-04' AND "fuente_texto" = 'CONADIS / MIES';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'INC-04' AND "notas_calidad" = 'La base del CONADIS solo cubre a personas con discapacidad. El total de beneficiarios de bonos y pensiones requiere la base del MIES/MDH, que no publica cifras por provincia.';
UPDATE "obs_indicadores" SET "nombre" = 'Crédito agropecuario', "actualizado_en" = now()
  WHERE "codigo" = 'ECO-08' AND "nombre" = 'Crédito agropecuario privado';
UPDATE "obs_indicadores" SET "formula" = 'Monto de crédito agropecuario público y privado', "actualizado_en" = now()
  WHERE "codigo" = 'ECO-08' AND "formula" = 'Monto de crédito agropecuario del sistema financiero privado';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'ECO-08' AND "notas_calidad" = 'El paquete del SNP trae el crédito privado (coincide con los boletines semestrales del MAG); el crédito público de BanEcuador no está incluido.';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'BIO-01' AND "notas_calidad" = 'Los archivos abiertos de la ABG solo traen el puerto de Santa Cruz: se publican el cantón y la isla, no un total de Galápagos.';
UPDATE "obs_indicadores" SET "notas_calidad" = 'Pocos casos al año: se publica también el promedio de 3 años.', "actualizado_en" = now()
  WHERE "codigo" = 'SAL-01' AND "notas_calidad" = 'Pocos casos al año: se publica también el promedio de 3 años. La ficha del SNP divide para nacimientos proyectados con el Censo 2010 (606, 605 y 604 en 2020–2022), no para los nacidos vivos registrados (407, 360 y 361): la tasa queda subestimada.';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'SAL-02' AND "notas_calidad" = 'La población objetivo de la ficha del SNP (unos 650 niños) es una proyección del Censo 2010; con los nacidos vivos registrados la cobertura sería mucho mayor (cerca de 97 % en 2020).';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'SAL-04' AND "notas_calidad" = 'El denominador de la ficha del SNP son mujeres de 15 a 19 años proyectadas con el Censo 2010.';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'EDU-04' AND "notas_calidad" = 'El denominador de la ficha del SNP son niños de 5 a 14 años proyectados con el Censo 2010 (6.349 a 6.596); el Censo 2022 cuenta 4.853, con lo que la tasa bruta de EGB rondaría el 103 %.';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'SEG-05' AND "notas_calidad" = 'Cuenta los incidentes de tránsito coordinados por el ECU 911 (choques, atropellos, volcamientos, estrellamientos y otros), no el registro de siniestros de la ANT. Un mismo siniestro que reportan varios servicios (tránsito y ambulancia) puede contarse más de una vez.';
UPDATE "obs_indicadores" SET "fuente_texto" = 'ANT, ECU 911', "actualizado_en" = now()
  WHERE "codigo" = 'SEG-05' AND "fuente_texto" = 'ECU 911';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'SEG-06' AND "notas_calidad" = 'Cuenta los incidentes de la Armada en espacios acuáticos coordinados por el ECU 911, sin los controles de embarcaciones. «Espacios acuáticos» es una categoría general del ECU 911 que puede incluir actividades que no son emergencias; desde 2025 el ECU 911 la separa en subtipos (búsqueda y rescate, embarcaciones extraviadas, accidentes), por eso la serie baja en 2025–2026.';
UPDATE "obs_indicadores" SET "fuente_texto" = 'DIRNEA, Armada', "actualizado_en" = now()
  WHERE "codigo" = 'SEG-06' AND "fuente_texto" = 'ECU 911 (Armada)';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'ECO-10' AND "notas_calidad" = 'El MAG (SIPA) levanta precios en Galápagos solo en algunos meses (pollo y lácteos por cantón en febrero de 2024; pollo en pie en enero de 2015). El valor provincial es el promedio simple de los cantones con precio.';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'SAL-07' AND "notas_calidad" = 'El RAS del INEC cuenta médicos y enfermeras de los establecimientos de salud en equivalentes a jornada completa (6 horas = 0,75; 4 horas = 0,5).';
UPDATE "obs_indicadores" SET "periodicidad" = 'Mensual', "actualizado_en" = now()
  WHERE "codigo" = 'AGU-01' AND "periodicidad" = 'Anual';
UPDATE "obs_indicadores" SET "formula" = 'Metros cúbicos facturados por el GAD', "actualizado_en" = now()
  WHERE "codigo" = 'AGU-01' AND "formula" = 'Volumen facturado promedio al mes que declara el GAD × 12 (medido + estimado + facturado a otros prestadores)';
UPDATE "obs_indicadores" SET "fuente_texto" = 'GAD municipales', "actualizado_en" = now()
  WHERE "codigo" = 'AGU-01' AND "fuente_texto" = 'INEC, encuesta a los GAD municipales (agua potable)';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'AGU-01' AND "notas_calidad" = 'Lo declara cada GAD municipal en la encuesta anual del INEC. Los volúmenes de 100 m³ al mes o menos para todo el cantón (el consumo de un usuario escrito en la casilla del volumen) y los estimados idénticos al medido (la misma cifra copiada) no se suman. Santa Cruz declara en 2024 las mismas cifras que en 2023.';
UPDATE "obs_indicadores" SET "periodicidad" = 'Mensual', "actualizado_en" = now()
  WHERE "codigo" = 'RES-01' AND "periodicidad" = 'Anual';
UPDATE "obs_indicadores" SET "formula" = 'Toneladas recolectadas por tipo (reciclable, orgánico, rechazo)', "actualizado_en" = now()
  WHERE "codigo" = 'RES-01' AND "formula" = 'Toneladas recolectadas al día que declara el GAD × días del año, por tipo (orgánicos, inorgánicos)';
UPDATE "obs_indicadores" SET "fuente_texto" = 'GAD municipales', "actualizado_en" = now()
  WHERE "codigo" = 'RES-01' AND "fuente_texto" = 'INEC, encuesta a los GAD municipales (residuos sólidos)';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'RES-01' AND "notas_calidad" = 'Lo declara cada GAD municipal en la encuesta anual del INEC. Isabela no declaró en 2019 y 2020 (esos años no tienen total provincial) y en 2022–2024 no separa todo lo recolectado: la diferencia va a «Sin clasificar».';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'ENE-01' AND "notas_calidad" = 'Energía bruta de las centrales de los sistemas no incorporados de Galápagos según los reportes de ARCONEL: térmicas de CELEC EP Termopichincha y solares y eólicas de la Empresa Eléctrica Galápagos. Baltra cuenta en el sistema de Santa Cruz.';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'ENE-02' AND "notas_calidad" = 'Energía facturada a los clientes regulados en el mes dividida para los clientes facturados, por parroquia (reporte de ARCONEL). El total incluye el alumbrado público, que no se muestra como categoría. Entre 2022 y 2023 la energía facturada sube de unos 53 a 74 GWh al año y la generada en las islas sube en la misma proporción: el salto está en los dos reportes de ARCONEL, no es un error de carga.';
UPDATE "obs_indicadores" SET "formula" = 'Galones despachados por tipo de combustible', "actualizado_en" = now()
  WHERE "codigo" = 'ENE-03' AND "formula" = 'Galones de gasolina y diésel despachados a la provincia, por producto';
UPDATE "obs_indicadores" SET "fuente_texto" = 'ARCERNNR, EP Petroecuador', "actualizado_en" = now()
  WHERE "codigo" = 'ENE-03' AND "fuente_texto" = 'EP Petroecuador (despachos del terminal de Baltra); Balance Energético Nacional';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'ENE-03' AND "notas_calidad" = 'No hay un archivo descargable: las cifras se transcriben a la plantilla estándar desde el reporte mensual de EP Petroecuador «Despachos mensuales por terminal y producto» (terminal de Baltra, que abastece a todas las islas) y, para los años cerrados, desde el Balance Energético Nacional (tabla 4.27, barriles × 42). El total son las gasolinas y el diésel, incluido el de generación eléctrica; la aviación (Jet A-1, Avgas) va aparte, fuera del total. Solo hay dato provincial.';
UPDATE "obs_indicadores" SET "formula" = 'Autorizaciones vigentes', "actualizado_en" = now()
  WHERE "codigo" = 'AGU-02' AND "formula" = 'Fuentes de agua cruda del sistema municipal de agua potable con autorización de caudal';
UPDATE "obs_indicadores" SET "fuente_texto" = 'MAATE', "actualizado_en" = now()
  WHERE "codigo" = 'AGU-02' AND "fuente_texto" = 'INEC, encuesta a los GAD municipales (agua potable)';
UPDATE "obs_indicadores" SET "notas_calidad" = '', "actualizado_en" = now()
  WHERE "codigo" = 'AGU-02' AND "notas_calidad" = 'El registro de autorizaciones del recurso hídrico del MAATE (datos abiertos 2020 y 2022) no trae ninguna en Galápagos. Se usa la pregunta de la encuesta del INEC a los GAD (desde 2021): cuántas fuentes de agua cruda del sistema de agua potable tienen autorización de caudal. Solo cubre las captaciones municipales, no otros usos del agua. La categoría «Sin autorización de caudal» cuenta las que no la tienen y no suma al total.';
