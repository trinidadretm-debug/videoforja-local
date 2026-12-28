"""Errores que se muestran a la persona: causa y qué hacer. El detalle técnico va al registro."""
from __future__ import annotations


class ErrorUsuario(Exception):
    def __init__(self, causa: str, que_hacer: str, detalle: str = "", codigo: int = 400):
        super().__init__(causa)
        self.causa, self.que_hacer, self.detalle, self.codigo = causa, que_hacer, detalle, codigo

    def publico(self) -> dict:
        return dict(causa=self.causa, que_hacer=self.que_hacer)


class FaltaVRAM(Exception):
    """La GPU se quedó sin memoria; el trabajador decide si reintenta."""


class Cancelado(Exception):
    """La generación se detuvo porque la persona la canceló."""
