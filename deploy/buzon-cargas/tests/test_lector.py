"""El ciclo completo contra un Graph simulado y un nodo simulado (HTTP reales en 127.0.0.1).
Cada compuerta tiene su control negativo; las respuestas se miden en el Graph (a quién y en qué
orden respecto del movimiento)."""

import json
import os
import tempfile
import unittest

from buzon.estado import Estado
from buzon.graph import Graph
from buzon.lector import Lector
from buzon.nodo import Nodo
from buzon.xlsx import revisar_aislado
from tests.apoyo import GraphSimulado, NodoSimulado, Reloj, ar, bomba, cabeceras, config, xlsx

DE = "ana.perez@ejemplo.cl"


def planilla(aid="a1", nombre="OC_2026-12.xlsx", datos=None):
    return {"id": aid, "name": nombre, "bytes": datos if datos is not None else xlsx(),
            "contentType": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}


FIRMA_IMG = {"id": "img", "name": "image001.png", "bytes": b"\x89PNG....", "contentType": "image/png", "isInline": True}


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.g = GraphSimulado()
        self.n = NodoSimulado()
        self.reloj = Reloj()
        self.cfg = config(self.tmp.name, graph_url=self.g.graph_url, login_url=self.g.login_url, nodo_url=self.n.url)
        self.estado = Estado(self.cfg.estado_archivo, reloj=self.reloj)
        self.lector = Lector(self.cfg, Graph(self.cfg, lambda: "secreto-de-prueba", reloj=self.reloj),
                             Nodo(self.cfg, reloj=self.reloj), self.estado, revisar_aislado)

    def tearDown(self):
        self.g.cerrar()
        self.n.cerrar()
        self.tmp.cleanup()

    def respuestas(self):
        return [e for e in self.g.eventos if e[0] == "responder"]

    def movidos(self):
        return [e for e in self.g.eventos if e[0] == "mover"]

    def avisos(self):
        return [e for e in self.g.eventos if e[0] == "aviso"]

    def carpeta_de(self, nombre):
        return self.g.carpetas.get(nombre)


class CaminoFeliz(Base):
    def test_control_carga_acuse_y_orden(self):
        self.g.agregar("m1", cabeceras(Reply_To="otro@malo.cl"), [planilla(), FIRMA_IMG])
        self.lector.ciclo()
        # Entregado una vez, a nombre de la dirección autenticada, con el acto.
        self.assertEqual(len(self.n.cargas), 1)
        c = self.n.cargas[0]
        self.assertEqual(c["a_nombre_de"], DE)
        self.assertEqual(c["acto"]["message_id"], "<abc123@ejemplo.cl>")
        self.assertEqual(c["acto"]["de"], DE)
        self.assertEqual(c["acto"]["authas"], "Anonymous")
        self.assertIn("dmarc=pass", c["acto"]["authentication_results"])
        self.assertEqual(c["archivos"], ["OC_2026-12.xlsx"])  # la imagen de firma se ignora
        # Movido a procesados ANTES de responder; la respuesta va al From, nunca a Reply-To.
        tipos = [e[0] for e in self.g.eventos]
        self.assertEqual(tipos, ["mover", "responder"])
        self.assertEqual(self.movidos()[0][2], self.carpeta_de("procesados"))
        self.assertEqual(self.respuestas()[0][2], [DE])
        # En el hilo, con las marcas de mensaje automático.
        mime = self.g.enviados[0]["mime"]
        self.assertEqual(mime["In-Reply-To"], "<abc123@ejemplo.cl>")
        self.assertEqual(mime["Auto-Submitted"], "auto-replied")
        self.assertEqual(mime["X-Auto-Response-Suppress"], "All")
        self.assertTrue(mime["Subject"].startswith("Re: "))
        self.assertNotIn("otro@malo.cl", str(mime))
        self.assertIn("Recibimos 1 planilla", self.g.enviados[0]["texto"])
        # Los adjuntos se bajaron por /$value.
        self.assertTrue(any(r[1].endswith("/attachments/a1/$value") for r in self.g.rutas))
        # La credencial de renovación rotó y quedó en su archivo 600.
        with open(self.cfg.renovacion_archivo) as f:
            self.assertEqual(f.read().strip(), self.n.renovacion)
        self.assertEqual(os.stat(self.cfg.renovacion_archivo).st_mode & 0o777, 0o600)

    def test_la_renovacion_rota_en_cada_uso(self):
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        primera = self.n.renovacion
        self.lector.nodo._token = None  # fuerza otra renovación
        self.g.agregar("m2", cabeceras(Message_ID="<otro@ejemplo.cl>"), [planilla()], imid="<otro@ejemplo.cl>")
        self.lector.ciclo()
        self.assertEqual(self.n.renovaciones, 2)
        self.assertNotEqual(primera, self.n.renovacion)
        with open(self.cfg.renovacion_archivo) as f:
            self.assertEqual(f.read().strip(), self.n.renovacion)

    def test_token_vencido_401_renueva_y_repite(self):
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.nodo.renovar()
        self.n.tokens.clear()  # el nodo ya no reconoce el token
        self.lector.ciclo()
        self.assertEqual(self.n.renovaciones, 2)
        self.assertEqual(len(self.respuestas()), 1)


class CompuertasDelCiclo(Base):
    def assertSinCargaNiRespuesta(self):
        self.assertEqual(self.n.cargas, [])
        self.assertEqual(self.respuestas(), [])

    def test_auto_submitted_archiva_sin_responder(self):
        self.g.agregar("m1", cabeceras(Auto_Submitted="auto-replied"), [planilla()])
        self.lector.ciclo()
        self.assertSinCargaNiRespuesta()
        self.assertEqual(self.movidos()[0][2], self.carpeta_de("procesados"))
        self.assertEqual(self.avisos(), [])

    def test_authas_forjado_va_a_cuarentena(self):
        self.g.agregar("m1", cabeceras(X_MS_Exchange_Organization_AuthAs=["Internal", "Anonymous"]), [planilla()])
        self.lector.ciclo()
        self.assertSinCargaNiRespuesta()
        self.assertEqual(self.movidos()[0][2], self.carpeta_de("cuarentena"))
        self.assertEqual(self.avisos()[0][1], "operador@ejemplo.cl")

    def test_ar_duplicada_va_a_cuarentena(self):
        dos = [ar("dmarc=pass action=none header.from=ejemplo.cl")] * 2
        self.g.agregar("m1", cabeceras(Authentication_Results=dos), [planilla()])
        self.lector.ciclo()
        self.assertSinCargaNiRespuesta()
        self.assertEqual(self.movidos()[0][2], self.carpeta_de("cuarentena"))

    def test_from_multiple_va_a_cuarentena(self):
        self.g.agregar("m1", cabeceras(From=["ana.perez@ejemplo.cl", "x@ejemplo.cl"]), [planilla()])
        self.lector.ciclo()
        self.assertSinCargaNiRespuesta()
        self.assertEqual(self.movidos()[0][2], self.carpeta_de("cuarentena"))

    def test_dmarc_rojo_va_a_cuarentena(self):
        self.g.agregar("m1", cabeceras(Authentication_Results=ar("dmarc=fail action=none header.from=ejemplo.cl")), [planilla()])
        self.lector.ciclo()
        self.assertSinCargaNiRespuesta()
        self.assertEqual(len(self.avisos()), 1)

    def test_interno_deshabilitado_por_omision(self):
        h = cabeceras(From="persona@cliente.example", X_MS_Exchange_Organization_AuthAs="Internal")
        self.g.agregar("m1", h, [planilla()])
        self.lector.ciclo()
        self.assertSinCargaNiRespuesta()
        self.assertEqual(self.movidos()[0][2], self.carpeta_de("cuarentena"))

    def test_interno_con_tenant_de_la_config_carga(self):
        # El lector pasa su `tenant_id` a la compuerta: con el propio carga, con otro va a cuarentena.
        self.cfg.interno_habilitado = True
        self.cfg.dominios_internos = ("cliente.example",)
        h = cabeceras(From="persona@cliente.example", X_MS_Exchange_Organization_AuthAs="Internal",
                      X_MS_Exchange_CrossTenant_AuthAs="Internal", X_MS_Exchange_CrossTenant_Id=self.cfg.tenant_id)
        self.g.agregar("m1", h, [planilla()])
        self.lector.ciclo()
        self.assertEqual(len(self.n.cargas), 1)
        self.assertEqual(self.n.cargas[0]["acto"]["authas"], "Internal")

    def test_interno_de_otro_tenant_va_a_cuarentena(self):
        self.cfg.interno_habilitado = True
        self.cfg.dominios_internos = ("cliente.example",)
        h = cabeceras(From="persona@cliente.example", X_MS_Exchange_Organization_AuthAs="Internal",
                      X_MS_Exchange_CrossTenant_AuthAs="Internal", X_MS_Exchange_CrossTenant_Id="otro-tenant")
        self.g.agregar("m1", h, [planilla()])
        self.lector.ciclo()
        self.assertSinCargaNiRespuesta()
        self.assertEqual(self.movidos()[0][2], self.carpeta_de("cuarentena"))
        self.assertEqual(len(self.avisos()), 1)

    def test_remitente_no_declarado_silencio(self):
        self.n.respuestas.append((403, {"estado": "rechazado", "error": "remitente-no-declarado",
                                         "motivo": "remitente-no-declarado", "remitente_declarado": False}))
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertEqual(len(self.n.cargas), 1)
        self.assertEqual(self.respuestas(), [])
        self.assertEqual(self.movidos()[0][2], self.carpeta_de("cuarentena"))
        self.assertEqual(len(self.avisos()), 1)

    def test_lote_con_un_adjunto_malo_no_carga_ninguno(self):
        self.estado.conocer_declarado(DE)
        self.g.agregar("m1", cabeceras(), [planilla(), planilla("a2", "macro.xlsx", xlsx({"xl/vbaProject.bin": b"1"}))])
        self.lector.ciclo()
        self.assertEqual(self.n.cargas, [])
        self.assertEqual(len(self.respuestas()), 1)
        texto = self.g.enviados[0]["texto"]
        self.assertIn("macro.xlsx", texto)
        self.assertNotIn("OC_2026-12.xlsx", texto)
        self.assertEqual([e[0] for e in self.g.eventos], ["mover", "responder"])

    def test_adjunto_malo_de_remitente_no_conocido_es_silencio(self):
        self.g.agregar("m1", cabeceras(), [planilla("a2", "macro.xlsm", b"PK\x03\x04")])
        self.lector.ciclo()
        self.assertSinCargaNiRespuesta()
        self.assertEqual(len(self.avisos()), 1)

    def test_xlsx_que_es_otra_cosa_y_bomba(self):
        self.estado.conocer_declarado(DE)
        self.g.agregar("m1", cabeceras(), [planilla("a1", "x.xlsx", b"%PDF-1.7"), planilla("a2", "b.xlsx", bomba(30 * 1024 * 1024))])
        self.lector.ciclo()
        self.assertEqual(self.n.cargas, [])
        texto = self.g.enviados[0]["texto"]
        self.assertIn("x.xlsx", texto)
        self.assertIn("b.xlsx", texto)

    def test_correo_sin_planillas(self):
        self.estado.conocer_declarado(DE)
        self.g.agregar("m1", cabeceras(), [FIRMA_IMG])
        self.lector.ciclo()
        self.assertEqual(self.n.cargas, [])
        self.assertIn("no trae planillas", self.g.enviados[0]["texto"])


class Idempotencia(Base):
    def test_correo_repetido_ya_procesado_no_responde(self):
        self.n.respuestas.append((200, {"estado": "ya-procesado", "remitente_declarado": True}))
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertEqual(self.respuestas(), [])
        self.assertEqual(self.movidos()[0][2], self.carpeta_de("procesados"))

    def test_archivo_repetido_en_otro_correo(self):
        self.n.respuestas.append((200, {"estado": "ya-estaba", "remitente_declarado": True,
                                         "mensaje": "ese archivo ya estaba cargado el 2026-12-20."}))
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertEqual(len(self.respuestas()), 1)
        self.assertIn("ya estaba cargado el 2026-12-20", self.g.enviados[0]["texto"])

    def test_rechazo_del_nodo_a_remitente_declarado(self):
        self.n.respuestas.append((400, {"estado": "rechazado", "error": "no-enruta", "remitente_declarado": True,
                                         "mensaje": "«x.xlsx» no corresponde a ningún tipo de archivo."}))
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertEqual(len(self.respuestas()), 1)
        self.assertIn("ningún tipo de archivo", self.g.enviados[0]["texto"])
        self.assertTrue(self.estado.es_declarado_conocido(DE))

    def test_cabecera_invalida_es_silencio_y_cuarentena(self):
        self.n.respuestas.append((400, {"estado": "rechazado", "error": "cabecera-invalida", "detalle": "x"}))
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertEqual(self.respuestas(), [])


class Reintentos(Base):
    def test_409_reintenta_el_mismo_acto_despues_de_90_s(self):
        self.n.respuestas.append((409, {"error": "standby"}))
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertEqual(len(self.n.cargas), 1)
        self.assertEqual(self.g.eventos, [])  # ni se mueve ni se responde
        self.assertIn("m1", self.g.bandeja)
        # Antes de la espera no se reintenta...
        self.reloj.t += 90
        self.lector.ciclo()
        self.assertEqual(len(self.n.cargas), 1)
        # ...y después, el MISMO acto.
        self.reloj.t += 31
        self.lector.ciclo()
        self.assertEqual(len(self.n.cargas), 2)
        self.assertEqual(self.n.cargas[0]["acto"], self.n.cargas[1]["acto"])
        self.assertEqual([e[0] for e in self.g.eventos], ["mover", "responder"])

    def test_503_y_corte_tambien_reintentan(self):
        self.n.respuestas.append((503, {}))
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertEqual(self.g.eventos, [])
        self.n.cerrar()  # corte de conexión
        self.reloj.t += 1000
        self.lector.ciclo()
        self.assertEqual(self.g.eventos, [])
        self.assertFalse(self.estado.detenido)

    def test_404_detiene_el_lector_sin_rechazar(self):
        self.n.respuestas.append((404, {}))
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.g.agregar("m2", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertTrue(self.estado.detenido)
        self.assertEqual(self.respuestas(), [])
        self.assertEqual(self.movidos(), [])
        self.assertEqual(len(self.avisos()), 1)
        self.assertEqual(len(self.n.cargas), 1)  # m2 no se intentó
        self.lector.ciclo()
        self.assertEqual(len(self.n.cargas), 1)

    def test_renovacion_rechazada_detiene(self):
        self.n.falla_renovar = 403
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertTrue(self.estado.detenido)
        self.assertEqual(self.respuestas(), [])

    def test_renovacion_en_standby_no_detiene(self):
        self.n.falla_renovar = 409
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertFalse(self.estado.detenido)
        self.assertEqual(self.g.eventos, [])

    def test_move_que_falla_no_repite_la_respuesta(self):
        self.g.falla_mover = True
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertEqual(len(self.respuestas()), 1)
        self.assertEqual(self.estado.disposicion("m1")["respondido"], True)
        # Ciclos siguientes con el move todavía roto: ni otra carga ni otra respuesta.
        for _ in range(3):
            self.reloj.t += 120
            self.lector.ciclo()
        self.assertEqual(len(self.respuestas()), 1)
        self.assertEqual(len(self.n.cargas), 1)
        # Cuando el move vuelve, el correo sale de la bandeja, sin responder de nuevo.
        self.g.falla_mover = False
        self.lector.ciclo()
        self.assertNotIn("m1", self.g.bandeja)
        self.assertEqual(len(self.respuestas()), 1)
        self.assertIsNone(self.estado.disposicion("m1"))


class ParcheDelJuicio(Base):
    def test_200_sin_estado_no_es_cargado(self):
        cuerpos = ({"archivos": []}, {"estado": "otra-cosa"}, b"<html>ok</html>")
        for i, cuerpo in enumerate(cuerpos):
            self.n.respuestas.append((200, cuerpo))
            imid = f"<s{i}@ejemplo.cl>"
            self.g.agregar(f"s{i}", cabeceras(Message_ID=imid), [planilla()], imid=imid)
        self.lector.ciclo()
        self.assertEqual(len(self.n.cargas), 3)
        self.assertEqual(self.respuestas(), [])
        self.assertEqual([e[2] for e in self.movidos()], [self.carpeta_de("cuarentena")] * 3)
        self.assertEqual(len(self.avisos()), 3)

    def test_403_html_detiene_no_es_silencio(self):
        self.n.respuestas.append((403, b"<html>prohibido</html>"))
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertTrue(self.estado.detenido)
        self.assertEqual(self.movidos(), [])

    def test_403_no_autorizado_de_remitente_declarado_se_contesta(self):
        self.n.respuestas.append((403, {"estado": "rechazado", "error": "no-autorizado", "remitente_declarado": True,
                                        "mensaje": "«OC.xlsx»: no estás autorizado para este tipo de archivo."}))
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertIn("no estás autorizado", self.g.enviados[0]["texto"])

    def test_el_nodo_redirige_y_no_recibe_otra_peticion(self):
        self.n.redirigir = True
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertEqual(self.n.peticiones, 1)  # el 302 no se siguió: el token no viajó a /robar
        self.assertEqual(self.g.eventos, [])
        self.assertFalse(self.estado.detenido)

    def test_graph_redirige_y_no_recibe_otra_peticion(self):
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.g.redirigir = True
        antes = len(self.g.rutas)
        self.lector.ciclo()
        # Token + la primera petición autenticada; ninguna a /otra.
        self.assertFalse(any("/otra" in r[1] for r in self.g.rutas))
        self.assertEqual(len(self.g.rutas) - antes, 2)

    def test_casilla_fuera_de_to_y_cc_va_a_cuarentena(self):
        # Replay: un correo legítimo (DKIM y DMARC en verde) dirigido a otra persona, reenviado a la casilla.
        self.g.agregar("m1", cabeceras(To="alguien@ejemplo.cl"), [planilla()])
        self.lector.ciclo()
        self.assertEqual(self.n.cargas, [])
        self.assertEqual(self.respuestas(), [])
        self.assertEqual(self.movidos()[0][2], self.carpeta_de("cuarentena"))

    def test_casilla_en_cc_sirve(self):
        self.g.agregar("m1", cabeceras(To="alguien@ejemplo.cl", Cc="Cargas <CARGAS@cliente.example>"), [planilla()])
        self.lector.ciclo()
        self.assertEqual(len(self.n.cargas), 1)

    def test_declarado_solo_si_el_nodo_lo_dice(self):
        self.n.respuestas.append((200, {"estado": "cargado"}))  # sin remitente_declarado
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertFalse(self.estado.es_declarado_conocido(DE))

    def test_ya_procesado_no_ensena_declarado(self):
        self.n.respuestas.append((200, {"estado": "ya-procesado", "remitente_declarado": True}))
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertFalse(self.estado.es_declarado_conocido(DE))

    def test_declarados_sobreviven_a_un_reinicio(self):
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertTrue(Estado(self.cfg.estado_archivo).es_declarado_conocido(DE))

    def test_la_bandeja_se_pagina(self):
        self.g.por_pagina = 2
        for i in range(5):
            imid = f"<p{i}@ejemplo.cl>"
            self.g.agregar(f"p{i}", cabeceras(Message_ID=imid), [planilla()], imid=imid)
        self.lector.ciclo()
        self.assertEqual(len(self.n.cargas), 5)

    def test_adjuntos_siguen_next_link(self):
        self.g.agregar("m1", cabeceras(), [planilla("a1", "uno.xlsx"), FIRMA_IMG, planilla("a2", "dos.xlsx")])
        self.lector.ciclo()
        self.assertEqual(self.n.cargas[0]["archivos"], ["uno.xlsx", "dos.xlsx"])

    def test_correo_que_falla_siempre_sale_a_cuarentena(self):
        self.g.agregar("m1", cabeceras(), [planilla()])
        original = self.lector.procesar
        self.lector.procesar = lambda gid: (_ for _ in ()).throw(RuntimeError("raro"))
        for _ in range(4):
            self.lector.ciclo()
        self.assertEqual(self.movidos(), [])
        self.lector.ciclo()
        self.assertEqual(self.movidos()[0][2], self.carpeta_de("cuarentena"))
        self.assertEqual(len(self.avisos()), 1)
        self.lector.procesar = original

    def test_message_id_sin_forma_va_a_cuarentena(self):
        self.g.agregar("m1", cabeceras(), [planilla()], imid="sin-angulos@ejemplo.cl")
        self.lector.ciclo()
        self.assertEqual(self.n.cargas, [])
        self.assertEqual(self.movidos()[0][2], self.carpeta_de("cuarentena"))


class SegundaRonda(Base):
    def test_5xx_del_nodo_es_reintento_y_no_cuarentena(self):
        self.n.respuestas.append((500, {"estado": "rechazado"}))
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertEqual(self.g.eventos, [])
        self.assertIn("m1", self.g.bandeja)
        self.reloj.t += 121
        self.lector.ciclo()
        self.assertEqual(len(self.n.cargas), 2)
        self.assertEqual([e[0] for e in self.g.eventos], ["mover", "responder"])

    def test_registro_no_disponible_reintenta(self):
        self.n.respuestas.append((503, {"estado": "rechazado", "error": "registro-no-disponible"}))
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertEqual(self.g.eventos, [])

    def test_cuerpo_invalido_y_sin_adjuntos_son_silencio(self):
        for i, error in enumerate(("cuerpo-invalido", "sin-adjuntos")):
            self.n.respuestas.append((400, {"estado": "rechazado", "error": error, "remitente_declarado": True}))
            imid = f"<c{i}@ejemplo.cl>"
            self.g.agregar(f"c{i}", cabeceras(Message_ID=imid), [planilla()], imid=imid)
        self.lector.ciclo()
        self.assertEqual(self.respuestas(), [])
        self.assertEqual([e[2] for e in self.movidos()], [self.carpeta_de("cuarentena")] * 2)

    def test_cargado_sin_declarado_no_se_contesta(self):
        self.n.respuestas.append((200, {"estado": "cargado"}))
        self.n.respuestas.append((200, {"estado": "ya-estaba", "mensaje": "ya estaba"}))
        for i in range(2):
            imid = f"<d{i}@ejemplo.cl>"
            self.g.agregar(f"d{i}", cabeceras(Message_ID=imid), [planilla()], imid=imid)
        self.lector.ciclo()
        self.assertEqual(self.respuestas(), [])
        self.assertEqual(len(self.avisos()), 2)

    def test_no_declarado_borra_de_declarados(self):
        self.estado.conocer_declarado(DE)
        self.n.respuestas.append((403, {"estado": "rechazado", "error": "remitente-no-declarado",
                                        "motivo": "remitente-no-declarado", "remitente_declarado": False}))
        self.g.agregar("m1", cabeceras(), [planilla()])
        self.lector.ciclo()
        self.assertFalse(self.estado.es_declarado_conocido(DE))
        self.assertFalse(Estado(self.cfg.estado_archivo).es_declarado_conocido(DE))

    def test_aviso_de_cuarentena_solo_tras_mover_y_una_vez(self):
        self.g.falla_mover = True
        self.g.agregar("m1", cabeceras(Authentication_Results=ar("dmarc=fail header.from=ejemplo.cl")), [planilla()])
        self.lector.ciclo()
        self.lector.ciclo()
        self.assertEqual(self.avisos(), [])  # el move no resultó: todavía no se avisa
        self.g.falla_mover = False
        self.lector.ciclo()
        self.assertEqual(len(self.avisos()), 1)
        self.lector.ciclo()
        self.assertEqual(len(self.avisos()), 1)

    def test_respuesta_que_revienta_no_tumba_el_ciclo(self):
        def revienta(*a, **kw):
            raise RuntimeError("Graph devolvió algo raro")

        self.lector.graph.responder = revienta
        self.lector.graph.enviar = revienta
        for i in range(2):
            imid = f"<r{i}@ejemplo.cl>"
            self.g.agregar(f"r{i}", cabeceras(Message_ID=imid), [planilla()], imid=imid)
        self.lector.ciclo()
        self.assertEqual(len(self.n.cargas), 2)
        self.assertEqual(len(self.movidos()), 2)

    def test_correo_con_graph_caido_no_tapa_la_fila(self):
        self.g.agregar("malo", cabeceras(Message_ID="<malo@ejemplo.cl>"), [planilla()], imid="<malo@ejemplo.cl>")
        self.g.falla_get.add("malo")
        for _ in range(5):
            self.lector.ciclo()
        # Tras cinco fallas transitorias se aparta (sin cuarentena: puede ser una caída de Graph)...
        self.assertFalse(self.estado.puede_intentar("malo"))
        self.assertEqual(self.movidos(), [])
        # ...y los correos nuevos pasan.
        self.g.agregar("bueno", cabeceras(), [planilla()])
        antes = sum(1 for r in self.g.rutas if r[1].split("?")[0].endswith("/messages/malo"))
        self.lector.ciclo()
        self.assertEqual(len(self.n.cargas), 1)
        self.assertEqual(sum(1 for r in self.g.rutas if r[1].split("?")[0].endswith("/messages/malo")), antes)


class Topes(Base):
    def test_tope_de_respuestas_por_remitente(self):
        self.cfg.tope_respuestas_hora = 2
        for i in range(4):
            imid = f"<m{i}@ejemplo.cl>"
            self.g.agregar(f"m{i}", cabeceras(Message_ID=imid), [planilla()], imid=imid)
        self.lector.ciclo()
        self.assertEqual(len(self.n.cargas), 4)
        self.assertEqual(len(self.respuestas()), 2)

    def test_tope_de_avisos_al_operador(self):
        self.cfg.tope_avisos_hora = 1
        for i in range(3):
            self.g.agregar(f"m{i}", cabeceras(Authentication_Results=ar("dmarc=fail header.from=ejemplo.cl")), [planilla()])
        self.lector.ciclo()
        self.assertEqual(len(self.avisos()), 1)
        self.assertEqual(len(self.movidos()), 3)


class Estado_(unittest.TestCase):
    def test_estado_atomico_y_600(self):
        with tempfile.TemporaryDirectory() as tmp:
            ruta = os.path.join(tmp, "estado.json")
            e = Estado(ruta)
            e.registrar_disposicion("x", "procesados", True)
            self.assertEqual(os.stat(ruta).st_mode & 0o777, 0o600)
            self.assertEqual(json.load(open(ruta))["mensajes"]["x"]["destino"], "procesados")
            self.assertEqual([f for f in os.listdir(tmp) if f.endswith(".tmp")], [])


if __name__ == "__main__":
    unittest.main()
