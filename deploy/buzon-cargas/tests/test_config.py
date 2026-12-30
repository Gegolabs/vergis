"""La configuración: lo que se exige al arrancar."""

import os
import unittest
from unittest import mock

from buzon import config

BASE = {
    "BUZON_TENANT_ID": "11111111-2222-4333-8444-555555555555",
    "BUZON_CLIENT_ID": "cliente-x",
    "BUZON_CASILLA": "cargas@cliente.example",
    "BUZON_OPERADOR": "operador@cliente.example",
}


def cargar(**kw):
    with mock.patch.dict(os.environ, {**BASE, **kw}, clear=True):
        return config.cargar()


class TenantConInterno(unittest.TestCase):
    """Con la compuerta interna encendida, BUZON_TENANT_ID tiene que ser un GUID: es lo que se compara
    con X-MS-Exchange-CrossTenant-Id."""

    def test_control_interno_con_guid(self):
        cfg = cargar(BUZON_INTERNO_HABILITADO="1", BUZON_DOMINIOS_INTERNOS="interno.example")
        self.assertTrue(cfg.interno_habilitado)

    def test_control_guid_en_mayusculas(self):
        cargar(BUZON_INTERNO_HABILITADO="1", BUZON_DOMINIOS_INTERNOS="interno.example",
               BUZON_TENANT_ID=BASE["BUZON_TENANT_ID"].upper())

    def test_interno_con_tenant_que_no_es_guid_no_arranca(self):
        for v in ("interno.example", "tenant-x", "11111111-2222-4333-8444-55555555555",
                  "11111111222243338444555555555555", "11111111-2222-4333-8444-555555555555x",
                  "{11111111-2222-4333-8444-555555555555}"):
            with self.assertRaises(config.ConfigError, msg=v) as e:
                cargar(BUZON_INTERNO_HABILITADO="1", BUZON_DOMINIOS_INTERNOS="interno.example", BUZON_TENANT_ID=v)
            self.assertIn("GUID", str(e.exception))

    def test_sin_interno_el_tenant_puede_ser_un_dominio(self):
        # El login de Graph acepta un dominio del tenant; sin la compuerta interna no se compara.
        self.assertFalse(cargar(BUZON_TENANT_ID="interno.example").interno_habilitado)


if __name__ == "__main__":
    unittest.main()
