import sys
from dataclasses import dataclass

@dataclass
class Point:
    x: float
    y: float

def norm(p: Point) -> float:
    """Euclidean norm."""
    return (p.x ** 2 + p.y ** 2) ** 0.5

if __name__ == "__main__":
    print(norm(Point(3, 4)))
