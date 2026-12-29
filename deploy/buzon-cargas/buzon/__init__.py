"""Lector de buzón de la carga por correo de Vergis (P5).

Lee una casilla por Microsoft Graph, autentica cada correo con las cabeceras que puso el receptor
de Microsoft (fail-closed), revisa los adjuntos `.xlsx` en un subproceso sin acceso a los secretos
y entrega el correo entero al nodo por `POST /cargar/servicio`. El nodo es la única autoridad de qué
se carga y a nombre de quién (juicio J-12): este lector autentica y entrega, no autoriza.

Solo biblioteca estándar: el contenedor no instala dependencias de terceros.
"""

__version__ = "0.1.0"
