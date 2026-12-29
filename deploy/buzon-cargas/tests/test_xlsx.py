"""Compuerta 4 (adjuntos): firma, contenido prohibido, bombas y aislamiento del subproceso."""

import os
import subprocess
import sys
import tempfile
import unittest

from buzon import xlsx as x
from tests.apoyo import CT_DOCX, CT_MACROS, CT_OK, bomba, config, falsear_tamano, xlsx

TOPES = dict(max_inflado=50 * 1024 * 1024, max_entradas=500, max_razon=200)


def revisar(datos, **kw):
    t = dict(TOPES, **kw)
    x.revisar_bytes(datos, t["max_inflado"], t["max_entradas"], t["max_razon"])


class Contenido(unittest.TestCase):
    def test_control_xlsx_valido(self):
        revisar(xlsx())

    def test_no_es_zip(self):
        with self.assertRaises(x.Invalido):
            revisar(b"%PDF-1.7 esto no es una planilla")

    def test_xlsx_que_es_otra_cosa(self):
        with self.assertRaises(x.Invalido):  # un .docx con extensión .xlsx
            revisar(xlsx(ct=CT_DOCX))
        with self.assertRaises(x.Invalido):
            revisar(xlsx(workbook=False))

    def test_macros(self):
        with self.assertRaisesRegex(x.Invalido, "vbaproject"):
            revisar(xlsx({"xl/vbaProject.bin": b"\x01\x02"}))
        with self.assertRaisesRegex(x.Invalido, "macros"):
            revisar(xlsx(ct=CT_MACROS))

    def test_embeddings(self):
        with self.assertRaisesRegex(x.Invalido, "embeddings"):
            revisar(xlsx({"xl/embeddings/oleObject1.bin": b"ole"}))

    def test_external_link(self):
        with self.assertRaisesRegex(x.Invalido, "externallink"):
            revisar(xlsx({"xl/externalLinks/externalLink1.xml": "<externalLink/>"}))

    def test_bomba_por_razon(self):
        with self.assertRaisesRegex(x.Invalido, "razón"):
            revisar(bomba(30 * 1024 * 1024))

    def test_bomba_por_bytes_reales(self):
        with self.assertRaisesRegex(x.Invalido, "tope"):
            revisar(bomba(30 * 1024 * 1024), max_inflado=5 * 1024 * 1024, max_razon=10 ** 9)

    def test_bomba_con_tamano_declarado_falso(self):
        datos = falsear_tamano(bomba(30 * 1024 * 1024), "xl/worksheets/sheet2.xml", 1000)
        # Control: el tope de bytes NO se viola por lo declarado (1000 B); se detecta igual.
        with self.assertRaises(x.Invalido):
            revisar(datos, max_razon=10 ** 9)
        # Con topes holgados, lo que delata el engaño es el inflado real ≠ lo declarado.
        with self.assertRaisesRegex(x.Invalido, "declarado falso"):
            revisar(datos, max_razon=10 ** 9, max_inflado=10 ** 9)

    def test_nombre_local_distinto_del_central(self):
        datos = bytearray(xlsx())
        i = datos.find(b"xl/worksheets/sheet1.xml")  # primera aparición: la cabecera local
        datos[i:i + 2] = b"XL"
        with self.assertRaisesRegex(x.Invalido, "cabecera local"):
            revisar(bytes(datos))

    def test_dtd_o_entidades_en_partes_xml(self):
        with self.assertRaisesRegex(x.Invalido, "DTD"):
            revisar(xlsx({"xl/worksheets/sheet2.xml": '<!DOCTYPE x [<!ENTITY a "b">]><worksheet/>'}))
        with self.assertRaisesRegex(x.Invalido, "DTD"):
            revisar(xlsx(ct='<!DOCTYPE Types SYSTEM "http://malo.example/x.dtd">' + CT_OK))

    def test_dtd_partida_entre_trozos(self):
        relleno = "a" * (x.TROZO - 4)
        with self.assertRaisesRegex(x.Invalido, "DTD"):
            revisar(xlsx({"xl/worksheets/sheet2.xml": relleno + "<!DOCTYPE z><w/>"}), max_razon=10 ** 9)

    def test_macros_por_parseo_y_no_por_texto(self):
        # Macro declarada como Default (no Override): se detecta.
        ct_default = CT_OK.replace("</Types>", '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/></Types>')
        with self.assertRaisesRegex(x.Invalido, "macros"):
            revisar(xlsx(ct=ct_default))
        # Control: el mismo texto en un comentario no es una declaración y no rechaza.
        ct_comentario = CT_OK.replace("</Types>", "<!-- application/vnd.ms-office.vbaProject --></Types>")
        revisar(xlsx(ct=ct_comentario))

    def test_dtd_en_una_entrada_que_no_es_xml(self):
        with self.assertRaisesRegex(x.Invalido, "DTD"):
            revisar(xlsx({"xl/media/imagen.bin": b'\x89PNG...<!ENTITY a "b">'}))

    def test_xml_con_nul_o_utf16(self):
        with self.assertRaisesRegex(x.Invalido, "NUL"):
            revisar(xlsx({"xl/worksheets/sheet2.xml": b"<w>\x00</w>"}))
        utf16 = '<!DOCTYPE x [<!ENTITY a "b">]><w/>'.encode("utf-16")  # con BOM
        with self.assertRaisesRegex(x.Invalido, "NUL|UTF-16"):
            revisar(xlsx({"xl/worksheets/sheet2.xml": utf16}))
        # Solo el BOM, sin NUL después: lo delata el BOM.
        with self.assertRaisesRegex(x.Invalido, "UTF-16"):
            revisar(xlsx({"xl/worksheets/sheet2.xml": b"\xff\xfe<w/>"}))
        # Control: la misma parte en UTF-8 con BOM UTF-8 se admite.
        revisar(xlsx({"xl/worksheets/sheet2.xml": "\ufeff<w/>".encode("utf-8")}))

    def test_cualquier_tipo_macroenabled(self):
        ct = CT_OK.replace("</Types>", '<Override PartName="/xl/x.xml" ContentType="application/vnd.ms-excel.addin.macroEnabled.main+xml"/></Types>')
        with self.assertRaisesRegex(x.Invalido, "macros"):
            revisar(xlsx(ct=ct))

    def test_demasiadas_entradas(self):
        extra = {f"xl/x{i}.xml": "<a/>" for i in range(20)}
        with self.assertRaisesRegex(x.Invalido, "entradas"):
            revisar(xlsx(extra), max_entradas=10)


class Aislamiento(unittest.TestCase):
    def test_revisar_aislado_control_y_negativo(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = config(tmp)
            self.assertIsNone(x.revisar_aislado(xlsx(), cfg))
            self.assertIn("vbaproject", x.revisar_aislado(xlsx({"xl/vbaProject.bin": b"1"}), cfg))
            self.assertIsNotNone(x.revisar_aislado(bomba(30 * 1024 * 1024), cfg))

    def test_subproceso_que_no_arranca_falla_cerrado(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = config(tmp)
            original = x.subprocess.run

            def falla(*a, **kw):
                raise OSError("no se pudo bajar de usuario")

            x.subprocess.run = falla
            try:
                self.assertIn("no aislada", x.revisar_aislado(xlsx(), cfg))
            finally:
                x.subprocess.run = original

    def test_sin_root_y_sin_permiso_falla_cerrado(self):
        if os.geteuid() == 0:
            self.skipTest("aplica solo a un proceso no root")
        with tempfile.TemporaryDirectory() as tmp:
            cfg = config(tmp, permitir_sin_aislar=False)
            self.assertIn("no aislada", x.revisar_aislado(xlsx(), cfg))

    @unittest.skipUnless(os.geteuid() == 0, "bajar de usuario exige root (corre en la imagen, en CI)")
    def test_el_hijo_no_lee_los_secretos(self):
        with tempfile.TemporaryDirectory() as tmp:
            os.chmod(tmp, 0o755)
            secreto = os.path.join(tmp, "secreto")
            with open(secreto, "w") as f:
                f.write("no-me-leas")
            os.chmod(secreto, 0o600)
            prog = f"open({secreto!r}).read(); print('LEIDO')"
            # Control positivo: sin bajar de usuario, el mismo programa SÍ lee el secreto.
            r = subprocess.run([sys.executable, "-c", prog], capture_output=True)
            self.assertIn(b"LEIDO", r.stdout)
            # Con el aislamiento del lector, no.
            r = subprocess.run([sys.executable, "-I", "-S", "-B", "-c", prog], capture_output=True, env={},
                               preexec_fn=x._preparar_hijo(True, 512 * 1024 * 1024, 10))
            self.assertNotIn(b"LEIDO", r.stdout)
            self.assertIn(b"PermissionError", r.stderr)

    def test_el_hijo_no_hereda_el_entorno(self):
        os.environ["BUZON_SECRETO_DE_PRUEBA"] = "x"
        try:
            r = subprocess.run([sys.executable, "-I", "-S", "-B", "-c", "import os;print(sorted(os.environ))"],
                               capture_output=True, env={}, preexec_fn=x._preparar_hijo(os.geteuid() == 0, 512 * 1024 * 1024, 10))
            self.assertNotIn(b"BUZON", r.stdout)
        finally:
            del os.environ["BUZON_SECRETO_DE_PRUEBA"]


if __name__ == "__main__":
    unittest.main()
