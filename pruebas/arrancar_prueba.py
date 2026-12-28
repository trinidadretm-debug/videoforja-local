"""Arranca el servicio verdadero con el motor de prueba."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from motor_de_prueba import MotorDePrueba
from servicio.__main__ import principal
if __name__ == "__main__":
    sys.exit(principal(lambda d: [MotorDePrueba(d.temporal)]))
