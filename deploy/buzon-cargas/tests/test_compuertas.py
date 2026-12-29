"""Compuertas 1 (bucles) y 2 (autenticación): cada una con su control positivo y sus negativos."""

import unittest

from buzon import compuertas as c
from tests.apoyo import ar, cabeceras

CASILLA = "cargas@cliente.example"


class Bucles(unittest.TestCase):
    def test_control_correo_normal_no_es_bucle(self):
        self.assertIsNone(c.es_bucle(cabeceras(), CASILLA))

    def test_auto_submitted(self):
        self.assertEqual(c.es_bucle(cabeceras(Auto_Submitted="auto-replied"), CASILLA), "Auto-Submitted")

    def test_auto_submitted_no_no_es_bucle(self):
        self.assertIsNone(c.es_bucle(cabeceras(Auto_Submitted="no"), CASILLA))

    def test_precedence(self):
        for v in ("bulk", "list", "junk"):
            self.assertEqual(c.es_bucle(cabeceras(Precedence=v), CASILLA), "Precedence")

    def test_from_vacio(self):
        self.assertEqual(c.es_bucle(cabeceras(From=None), CASILLA), "remitente vacío")

    def test_from_propia_casilla(self):
        self.assertEqual(c.es_bucle(cabeceras(From="Mira <Cargas@Cliente.Example>"), CASILLA), "From es la propia casilla")

    def test_rebote(self):
        self.assertIsNotNone(c.es_bucle(cabeceras(Return_Path="<>"), CASILLA))
        self.assertIsNotNone(c.es_bucle(cabeceras(Content_Type="multipart/report; report-type=delivery-status"), CASILLA))


class Autenticacion(unittest.TestCase):
    def test_control_externo_valido(self):
        r = c.autenticar(cabeceras())
        self.assertIsInstance(r, c.Autenticado)
        self.assertEqual(r.direccion, "ana.perez@ejemplo.cl")
        self.assertEqual(r.via, "externo")

    def test_reply_to_y_sender_se_ignoran(self):
        r = c.autenticar(cabeceras(Reply_To="atacante@malo.cl", Sender="otro@malo.cl"))
        self.assertIsInstance(r, c.Autenticado)
        self.assertEqual(r.direccion, "ana.perez@ejemplo.cl")

    # --- From ------------------------------------------------------------------------------
    def test_from_multiple_cabeceras(self):
        r = c.autenticar(cabeceras(From=["ana.perez@ejemplo.cl", "otro@ejemplo.cl"]))
        self.assertIsInstance(r, c.Rechazo)

    def test_from_dos_direcciones(self):
        self.assertIsInstance(c.autenticar(cabeceras(From="ana.perez@ejemplo.cl, otro@ejemplo.cl")), c.Rechazo)

    def test_from_grupo(self):
        self.assertIsInstance(c.autenticar(cabeceras(From="Equipo: ana.perez@ejemplo.cl;")), c.Rechazo)

    def test_from_ambiguo(self):
        # Una dirección escondida en el nombre visible no es la que cuenta: se rechaza la ambigüedad.
        for v in ('"ana.perez@ejemplo.cl" <x@malo.cl', "ana.perez@ejemplo.cl@malo.cl", "<ana.perez@ejemplo.cl", ""):
            self.assertIsInstance(c.autenticar(cabeceras(From=v)), c.Rechazo, v)

    # --- Authentication-Results ----------------------------------------------------------
    def test_ar_duplicada(self):
        dos = [ar("dmarc=pass action=none header.from=ejemplo.cl")] * 2
        self.assertIsInstance(c.autenticar(cabeceras(Authentication_Results=dos)), c.Rechazo)

    def test_ar_ausente(self):
        self.assertIsInstance(c.autenticar(cabeceras(Authentication_Results=None)), c.Rechazo)

    def test_ar_de_otro_authserv_no_cuenta(self):
        # Una AR que no es del receptor de Microsoft no sirve como evidencia...
        solo_otra = [ar("dmarc=pass header.from=ejemplo.cl", "mx.malo.cl")]
        self.assertIsInstance(c.autenticar(cabeceras(Authentication_Results=solo_otra)), c.Rechazo)
        # ...y junto a la del receptor se ignora (control: la del receptor decide).
        ambas = [ar("dmarc=pass action=none header.from=ejemplo.cl"), ar("dmarc=fail header.from=ejemplo.cl", "mx.malo.cl")]
        self.assertIsInstance(c.autenticar(cabeceras(Authentication_Results=ambas)), c.Autenticado)

    # --- AuthAs ----------------------------------------------------------------------------
    def test_authas_duplicado_forjado(self):
        r = c.autenticar(cabeceras(X_MS_Exchange_Organization_AuthAs=["Internal", "Anonymous"]))
        self.assertIsInstance(r, c.Rechazo)

    def test_authas_ausente(self):
        self.assertIsInstance(c.autenticar(cabeceras(X_MS_Exchange_Organization_AuthAs=None)), c.Rechazo)

    def test_authas_internal_deshabilitado_por_omision(self):
        r = c.autenticar(cabeceras(From="persona@cliente.example", X_MS_Exchange_Organization_AuthAs="Internal"))
        self.assertIsInstance(r, c.Rechazo)
        self.assertIn("deshabilitada", r.motivo)

    def test_authas_internal_habilitado_solo_para_dominio_interno(self):
        h = cabeceras(From="persona@cliente.example", X_MS_Exchange_Organization_AuthAs="Internal")
        self.assertIsInstance(c.autenticar(h, True, ("cliente.example",)), c.Autenticado)
        forjado = cabeceras(From="x@ejemplo.cl", X_MS_Exchange_Organization_AuthAs="Internal")
        self.assertIsInstance(c.autenticar(forjado, True, ("cliente.example",)), c.Rechazo)

    def test_authas_desconocido(self):
        self.assertIsInstance(c.autenticar(cabeceras(X_MS_Exchange_Organization_AuthAs="Partner")), c.Rechazo)

    # --- DMARC -----------------------------------------------------------------------------
    def test_dmarc_rojo(self):
        for res in ("fail", "none", "bestguesspass", "temperror"):
            h = cabeceras(Authentication_Results=ar(f"spf=pass; dmarc={res} action=none header.from=ejemplo.cl"))
            self.assertIsInstance(c.autenticar(h), c.Rechazo, res)

    def test_dmarc_header_from_de_otro_dominio(self):
        h = cabeceras(Authentication_Results=ar("dmarc=pass action=none header.from=malo.cl"))
        self.assertIsInstance(c.autenticar(h), c.Rechazo)
        # Un subdominio o un sufijo no es el mismo dominio.
        h = cabeceras(From="ana@sub.ejemplo.cl", Authentication_Results=ar("dmarc=pass header.from=ejemplo.cl"))
        self.assertIsInstance(c.autenticar(h), c.Rechazo)

    def test_dmarc_doble(self):
        h = cabeceras(Authentication_Results=ar("dmarc=fail header.from=ejemplo.cl; dmarc=pass header.from=ejemplo.cl"))
        self.assertIsInstance(c.autenticar(h), c.Rechazo)

    def test_dmarc_en_un_comentario_no_cuenta(self):
        h = cabeceras(Authentication_Results=ar("spf=pass (dmarc=pass header.from=ejemplo.cl) smtp.mailfrom=ejemplo.cl"))
        self.assertIsInstance(c.autenticar(h), c.Rechazo)

    def test_ar_plegada(self):
        h = cabeceras(Authentication_Results="mx.microsoft.com 1; spf=pass\r\n smtp.mailfrom=ejemplo.cl;\r\n\tdmarc=pass action=none\r\n header.from=ejemplo.cl")
        self.assertIsInstance(c.autenticar(h), c.Autenticado)


if __name__ == "__main__":
    unittest.main()
