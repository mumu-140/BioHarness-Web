"""W1 read adapters of the light backend-for-frontend (roadmap phase W1).

Each module adapts exactly one owner's public read interface and returns the
owner's answer unchanged inside a small envelope (source, observation time,
content hash). Nothing here writes, keeps scientific state, reads an owner's
private store or derives what an owner has not published; a missing public
read is answered as ``unavailable`` with its gap id.
"""
from .homepage import create_homepage_router
from .router import create_bff_router
from .w3_projects import create_w3_projects_router
from .w6_runner import create_w6_runner_router

__all__ = [
    "create_bff_router",
    "create_homepage_router",
    "create_w3_projects_router",
    "create_w6_runner_router",
]
