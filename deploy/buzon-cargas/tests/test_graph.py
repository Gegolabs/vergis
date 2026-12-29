"""Adaptador Graph y latido: respuestas inesperadas del token, MIME saliente, enlace simbólico."""

import os
import tempfile
import unittest

from buzon import __main__ as principal
from buzon.graph import Graph, GraphError, hilo, mime
from tests.apoyo import GraphSimulado, config


class Token(unittest.TestCase):
    def test_cuerpo_de_token_inesperado_es_graph_error(self):
        g = GraphSimulado()
        try:
            original = g.manejar

            def sin_token(metodo, ruta, cab, cuerpo):
                if ruta.startswith("/login/"):
                    return 200, {"Content-Type": "application/json"}, b'{"otra": "cosa"}'
                return original(metodo, ruta, cab, cuerpo)

            g.manejar = sin_token
            with tempfile.TemporaryDirectory() as tmp:
                cfg = config(tmp, graph_url=g.graph_url, login_url=g.login_url)
                with self.assertRaises(GraphError):
                    Graph(cfg, lambda: "secreto-de-prueba").pendientes()
        finally:
            g.cerrar()


class Mime(unittest.TestCase):
    def test_cabeceras_y_sin_inyeccion(self):
        crudo = mime("cargas@cliente.example", "ana@ejemplo.cl", "Re: x\r\nBcc: otro@malo.cl", "hola",
                     "<a@ejemplo.cl>", "<b@ejemplo.cl>\r\nBcc: otro@malo.cl")
        texto = crudo.decode()
        self.assertIn("Auto-Submitted: auto-replied", texto)
        self.assertIn("X-Auto-Response-Suppress: All", texto)
        self.assertIn("In-Reply-To: <a@ejemplo.cl>", texto)
        self.assertNotIn("\r\nBcc:", texto)

    def test_aviso_es_auto_generated(self):
        self.assertIn(b"Auto-Submitted: auto-generated", mime("a@b.example", "c@d.example", "s", "t"))


class Hilo(unittest.TestCase):
    def _cabeceras(self, crudo: bytes) -> dict:
        texto = crudo.decode("ascii")
        cab = texto.split("\n\n", 1)[0].split("\r\n\r\n", 1)[0]
        lineas = cab.replace("\r\n", "\n").split("\n")
        return {l.split(":", 1)[0]: l.split(":", 1)[1].strip() for l in lineas if ":" in l and not l[:1].isspace()}, cab

    def test_id_largo_y_tres_references_sin_plegar_ni_codificar(self):
        largo = "<" + "a" * 60 + "@" + "correo.ejemplo.cl" + ">"
        self.assertGreaterEqual(len(largo), 80)
        refs = "<uno@ejemplo.cl> <dos@ejemplo.cl>\r\n <tres@ejemplo.cl>"
        cab, crudo = self._cabeceras(mime("cargas@cliente.example", "ana@ejemplo.cl", "Re: x", "hola", largo, refs))
        self.assertIn("In-Reply-To: " + largo, crudo)
        self.assertEqual(cab["In-Reply-To"], largo)
        self.assertEqual(cab["References"], f"<uno@ejemplo.cl> <dos@ejemplo.cl> <tres@ejemplo.cl> {largo}")
        for linea in crudo.splitlines():
            if linea.startswith(("In-Reply-To", "References")):
                self.assertNotIn("=?", linea)

    def test_references_se_acota_por_ids_enteros(self):
        refs = " ".join(f"<id{i:04d}-{'x' * 30}@ejemplo.cl>" for i in range(60))
        irt, r = hilo("<final@ejemplo.cl>", refs)
        self.assertLessEqual(len(r), 900)
        self.assertTrue(r.endswith("<final@ejemplo.cl>"))
        self.assertTrue(all(p.startswith("<") and p.endswith(">") for p in r.split()))
        self.assertNotIn("<id0000-", r)  # se descartan los más viejos, desde la izquierda

    def test_id_que_no_sirve_va_sin_hilo(self):
        for malo in ("<ñandú@ejemplo.cl>", "sin-angulos@ejemplo.cl", "<a b@ejemplo.cl>", "<" + "a" * 950 + "@x.cl>"):
            self.assertEqual(hilo(malo, ""), ("", ""), malo)
            crudo = mime("cargas@cliente.example", "ana@ejemplo.cl", "Re: x", "hola", malo, "")
            self.assertNotIn(b"In-Reply-To", crudo)

    def test_asunto_normalizado(self):
        crudo = mime("a@b.example", "c@d.example", "  Re:   planilla\r\n\tde   marzo ", "t").decode()
        self.assertIn("Subject: Re: planilla de marzo\r\n", crudo.replace("\n", "\r\n").replace("\r\r", "\r"))


class SiguientePagina(unittest.TestCase):
    def test_next_link_a_otro_host_no_se_sigue(self):
        g = GraphSimulado()
        try:
            g.por_pagina = 1
            g.next_ajeno = True
            g.agregar("m1", [])
            g.agregar("m2", [])
            with tempfile.TemporaryDirectory() as tmp:
                cfg = config(tmp, graph_url=g.graph_url, login_url=g.login_url)
                with self.assertRaises(GraphError):
                    Graph(cfg, lambda: "secreto-de-prueba").pendientes()
            self.assertEqual(sum(1 for r in g.rutas if "inbox/messages" in r[1]), 1)
        finally:
            g.cerrar()


class Latido(unittest.TestCase):
    def test_no_sigue_un_enlace_simbolico(self):
        with tempfile.TemporaryDirectory() as tmp:
            blanco = os.path.join(tmp, "blanco")
            with open(blanco, "w") as f:
                f.write("intacto")
            enlace = os.path.join(tmp, "latido")
            os.symlink(blanco, enlace)
            original = principal.LATIDO
            principal.LATIDO = enlace
            try:
                with self.assertRaises(OSError):
                    principal._latir("123")
                self.assertEqual(principal.salud(), 1)
            finally:
                principal.LATIDO = original
            with open(blanco) as f:
                self.assertEqual(f.read(), "intacto")

    def test_control_latido_normal(self):
        with tempfile.TemporaryDirectory() as tmp:
            original = principal.LATIDO
            principal.LATIDO = os.path.join(tmp, "latido")
            try:
                import time

                principal._latir(str(int(time.time())))
                self.assertEqual(principal.salud(), 0)
            finally:
                principal.LATIDO = original


if __name__ == "__main__":
    unittest.main()
