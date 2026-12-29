"""Adaptador Graph y latido: respuestas inesperadas del token, MIME saliente, enlace simbólico."""

import os
import tempfile
import unittest

from buzon import __main__ as principal
from buzon.graph import Graph, GraphError, mime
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
