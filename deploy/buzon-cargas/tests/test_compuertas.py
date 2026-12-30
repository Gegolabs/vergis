"""Compuertas 1 (bucles) y 2 (autenticación): cada una con su control positivo y sus negativos."""

import unittest

from buzon import compuertas as c
from tests.apoyo import ar, cabeceras

CASILLA = "cargas@cliente.example"
# Tenant ficticio: el real vive solo en la configuración del despliegue.
TENANT = "11111111-2222-4333-8444-555555555555"
DOM_INTERNO = "interno.example"


def interno(**kw):
    """La forma medida el 30-12 en un correo interno real, con datos ficticios: una sola
    Authentication-Results de mx.microsoft.com con dkim=none y dmarc=none, AuthAs: Internal en la
    organización y entre tenants, y una sola X-MS-Exchange-CrossTenant-Id."""
    base = dict(
        From="Persona Ficticia <persona.ficticia@interno.example>",
        Authentication_Results="mx.microsoft.com 1; dkim=none (message not signed) header.d=none;"
                               "dmarc=none action=none header.from=interno.example;",
        X_MS_Exchange_Organization_AuthAs="Internal",
        X_MS_Exchange_CrossTenant_AuthAs="Internal",
        X_MS_Exchange_CrossTenant_Id=TENANT,
    )
    base.update(kw)
    return cabeceras(**base)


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


class Destinatario(unittest.TestCase):
    def test_casilla_en_to(self):
        self.assertTrue(c.casilla_destinataria(cabeceras(), CASILLA))

    def test_casilla_en_cc_con_nombre_y_mayusculas(self):
        self.assertTrue(c.casilla_destinataria(cabeceras(To="x@ejemplo.cl", Cc="Cargas <CARGAS@Cliente.Example>"), CASILLA))

    def test_casilla_ausente(self):
        self.assertFalse(c.casilla_destinataria(cabeceras(To="x@ejemplo.cl"), CASILLA))
        # Mencionarla en el nombre visible no cuenta.
        self.assertFalse(c.casilla_destinataria(cabeceras(To='"cargas@cliente.example" <x@ejemplo.cl>'), CASILLA))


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

    def test_ar_de_otro_authserv_va_a_cuarentena(self):
        # Exactamente UNA AR en total, y del receptor de Microsoft: una sola de otro authserv-id no sirve...
        solo_otra = [ar("dmarc=pass header.from=ejemplo.cl", "mx.malo.cl")]
        self.assertIsInstance(c.autenticar(cabeceras(Authentication_Results=solo_otra)), c.Rechazo)
        # ...y una segunda AR de cualquiera, aunque la del receptor esté en verde, también es cuarentena.
        ambas = [ar("dmarc=pass action=none header.from=ejemplo.cl"), ar("dmarc=pass header.from=ejemplo.cl", "mx.malo.cl")]
        r = c.autenticar(cabeceras(Authentication_Results=ambas))
        self.assertIsInstance(r, c.Rechazo)
        self.assertIn("2 Authentication-Results", r.motivo)

    def test_forma_medida_en_la_casilla_real(self):
        # Lo leído por Graph el 29-12 (correo externo), con dominios de ejemplo.
        h = cabeceras(
            From="Alguien <alguien@remitente.example>",
            Authentication_Results="mx.microsoft.com 1; spf=pass (sender IP is 192.0.2.10) smtp.mailfrom=remitente.example; "
                                   "dkim=pass (signature was verified) header.d=remitente.example;dmarc=pass action=none "
                                   "header.from=remitente.example;compauth=pass reason=100",
            X_MS_Exchange_Organization_AuthAs="Anonymous",
            X_MS_Exchange_CrossTenant_AuthAs="Anonymous",
        )
        r = c.autenticar(h)
        self.assertIsInstance(r, c.Autenticado)
        self.assertEqual(r.direccion, "alguien@remitente.example")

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
        h = cabeceras(From="persona@cliente.example", X_MS_Exchange_Organization_AuthAs="Internal",
                      X_MS_Exchange_CrossTenant_AuthAs="Internal", X_MS_Exchange_CrossTenant_Id=TENANT)
        self.assertIsInstance(c.autenticar(h, True, ("cliente.example",), TENANT), c.Autenticado)
        forjado = cabeceras(From="x@ejemplo.cl", X_MS_Exchange_Organization_AuthAs="Internal",
                            X_MS_Exchange_CrossTenant_Id=TENANT)
        r = c.autenticar(forjado, True, ("cliente.example",), TENANT)
        self.assertIsInstance(r, c.Rechazo)
        self.assertIn("no es interno", r.motivo)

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


class CrossTenant(unittest.TestCase):
    """Rama interna: exactamente una X-MS-Exchange-CrossTenant-Id, igual al tenant de la config."""

    def aut(self, h, habilitado=True, dominios=(DOM_INTERNO,), tenant=TENANT):
        return c.autenticar(h, habilitado, dominios, tenant)

    def test_control_forma_interna_medida(self):
        r = self.aut(interno())
        self.assertIsInstance(r, c.Autenticado)
        self.assertEqual(r.via, "interno")
        self.assertEqual(r.direccion, "persona.ficticia@interno.example")

    def test_crosstenant_ausente(self):
        r = self.aut(interno(X_MS_Exchange_CrossTenant_Id=None))
        self.assertIsInstance(r, c.Rechazo)
        self.assertIn("sin X-MS-Exchange-CrossTenant-Id", r.motivo)

    def test_crosstenant_repetida_aunque_ambas_sean_correctas(self):
        r = self.aut(interno(X_MS_Exchange_CrossTenant_Id=[TENANT, TENANT]))
        self.assertIsInstance(r, c.Rechazo)
        self.assertIn("2 X-MS-Exchange-CrossTenant-Id", r.motivo)

    def test_crosstenant_repetida_con_nombres_en_distinta_caja(self):
        h = interno() + [{"name": "x-ms-exchange-crosstenant-id", "value": TENANT}]
        r = self.aut(h)
        self.assertIsInstance(r, c.Rechazo)
        self.assertIn("2 X-MS-Exchange-CrossTenant-Id", r.motivo)

    def test_crosstenant_de_otro_tenant(self):
        r = self.aut(interno(X_MS_Exchange_CrossTenant_Id="99999999-8888-4777-8666-555555555555"))
        self.assertIsInstance(r, c.Rechazo)
        self.assertIn("de otro tenant", r.motivo)

    def test_crosstenant_vacia(self):
        r = self.aut(interno(X_MS_Exchange_CrossTenant_Id=""))
        self.assertIsInstance(r, c.Rechazo)
        self.assertIn("de otro tenant", r.motivo)

    def test_crosstenant_vacia_y_config_sin_tenant(self):
        r = self.aut(interno(X_MS_Exchange_CrossTenant_Id=""), tenant="")
        self.assertIsInstance(r, c.Rechazo)
        self.assertIn("sin tenant declarado", r.motivo)

    # --- X-MS-Exchange-CrossTenant-AuthAs: lo que distingue el origen interno junto con AuthAs ----
    def test_ct_authas_ausente(self):
        r = self.aut(interno(X_MS_Exchange_CrossTenant_AuthAs=None))
        self.assertIsInstance(r, c.Rechazo)
        self.assertIn("sin X-MS-Exchange-CrossTenant-AuthAs", r.motivo)

    def test_ct_authas_repetido(self):
        r = self.aut(interno(X_MS_Exchange_CrossTenant_AuthAs=["Internal", "Internal"]))
        self.assertIsInstance(r, c.Rechazo)
        self.assertIn("2 X-MS-Exchange-CrossTenant-AuthAs", r.motivo)

    def test_ct_authas_repetido_internal_y_anonymous(self):
        r = self.aut(interno(X_MS_Exchange_CrossTenant_AuthAs=["Internal", "Anonymous"]))
        self.assertIsInstance(r, c.Rechazo)
        self.assertIn("2 X-MS-Exchange-CrossTenant-AuthAs (se exige exactamente una)", r.motivo)

    def test_ct_authas_anonymous(self):
        r = self.aut(interno(X_MS_Exchange_CrossTenant_AuthAs="Anonymous"))
        self.assertIsInstance(r, c.Rechazo)
        self.assertIn("X-MS-Exchange-CrossTenant-AuthAs: Anonymous", r.motivo)

    def test_ct_authas_mayusculas_y_espacios(self):
        self.assertIsInstance(self.aut(interno(X_MS_Exchange_CrossTenant_AuthAs="  INTERNAL ")), c.Autenticado)

    def test_externo_anonymous_con_tenant_propio_sigue_por_dmarc(self):
        # Lo medido en la casilla real: el externo también trae una CrossTenant-Id con el tenant propio.
        h = cabeceras(X_MS_Exchange_CrossTenant_AuthAs="Anonymous", X_MS_Exchange_CrossTenant_Id=TENANT)
        r = c.autenticar(h, True, (DOM_INTERNO,), TENANT)
        self.assertIsInstance(r, c.Autenticado)
        self.assertEqual(r.via, "externo")
        rojo = cabeceras(X_MS_Exchange_CrossTenant_AuthAs="Anonymous", X_MS_Exchange_CrossTenant_Id=TENANT,
                         Authentication_Results=ar("dmarc=fail action=none header.from=ejemplo.cl"))
        r = c.autenticar(rojo, True, (DOM_INTERNO,), TENANT)
        self.assertIsInstance(r, c.Rechazo)
        self.assertEqual(r.motivo, "dmarc=fail")

    def test_sin_tenant_en_la_config_no_acepta_ningun_interno(self):
        r = self.aut(interno(), tenant="")
        self.assertIsInstance(r, c.Rechazo)
        self.assertIn("sin tenant declarado", r.motivo)
        self.assertIsInstance(c.autenticar(interno(), True, (DOM_INTERNO,)), c.Rechazo)

    def test_mayusculas_y_espacios_del_mismo_tenant(self):
        r = self.aut(interno(X_MS_Exchange_CrossTenant_Id="  " + TENANT.upper() + " "))
        self.assertIsInstance(r, c.Autenticado)
        self.assertIsInstance(self.aut(interno(), tenant=" " + TENANT.upper()), c.Autenticado)

    def test_dominio_no_interno_con_tenant_correcto(self):
        r = self.aut(interno(From="persona.ficticia@otro.example"))
        self.assertIsInstance(r, c.Rechazo)
        self.assertIn("no es interno", r.motivo)

    def test_compuerta_interna_apagada_con_tenant_correcto(self):
        r = self.aut(interno(), habilitado=False)
        self.assertIsInstance(r, c.Rechazo)
        self.assertIn("deshabilitada", r.motivo)

    def test_externo_no_se_afecta(self):
        # Anonymous + DMARC pass: igual sin CrossTenant-Id, con la propia, con otra y repetida.
        for v in (None, TENANT, "99999999-8888-4777-8666-555555555555", [TENANT, TENANT]):
            r = c.autenticar(cabeceras(X_MS_Exchange_CrossTenant_Id=v), True, (DOM_INTERNO,), TENANT)
            self.assertIsInstance(r, c.Autenticado, v)
            self.assertEqual(r.via, "externo")


class ExternoConTenantPropio(unittest.TestCase):
    """El caso de los tres correos EXTERNOS medidos el 30-12 en la casilla real (anonimizados): traen
    AuthAs: Anonymous, una sola X-MS-Exchange-CrossTenant-Id con el tenant PROPIO, CrossTenant-AuthAs:
    Anonymous y una CrossTenant-AuthSource de un servidor de entrada de Microsoft. El CrossTenant-Id
    correcto no prueba nada: con el chequeo anterior (solo CrossTenant-Id) habrían pasado por internos
    si alguien forjaba AuthAs: Internal."""

    def externo(self, **kw):
        base = dict(
            From="Persona Ficticia <persona.ficticia@interno.example>",
            X_MS_Exchange_Organization_AuthAs="Anonymous",
            X_MS_Exchange_CrossTenant_Id=TENANT,
            X_MS_Exchange_CrossTenant_AuthAs="Anonymous",
            X_MS_Exchange_CrossTenant_AuthSource="entrada1.mx.example",
        )
        base.update(kw)
        return cabeceras(**base)

    def aut(self, h):
        return c.autenticar(h, True, (DOM_INTERNO,), TENANT)

    def test_a_from_interno_sin_dmarc_pass_no_autentica(self):
        for res in ("dmarc=none action=none header.from=interno.example",
                    "dmarc=fail action=none header.from=interno.example",
                    "dmarc=pass action=none header.from=otro.example"):
            r = self.aut(self.externo(Authentication_Results=ar(res)))
            self.assertIsInstance(r, c.Rechazo, res)

    def test_a_control_con_dmarc_pass_del_dominio_va_por_externo(self):
        r = self.aut(self.externo(Authentication_Results=ar("dmarc=pass action=none header.from=interno.example")))
        self.assertIsInstance(r, c.Autenticado)
        self.assertEqual(r.via, "externo")

    def test_b_authas_internal_forjado_con_ct_authas_anonymous(self):
        for res in ("dmarc=none action=none header.from=interno.example",
                    "dmarc=pass action=none header.from=otro.example"):
            h = self.externo(X_MS_Exchange_Organization_AuthAs="Internal", Authentication_Results=ar(res))
            r = self.aut(h)
            self.assertIsInstance(r, c.Rechazo, res)
            self.assertIn("X-MS-Exchange-CrossTenant-AuthAs: Anonymous", r.motivo)


if __name__ == "__main__":
    unittest.main()
