from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse

from ..config import get_hub_mcp_url
from ..services.mcp_bridge import (
    HUB_MCP_TOOLS,
    MCP_PROTOCOL_VERSION,
    handle_mcp_jsonrpc,
    register_hub_mcp_in_clis,
)

router = APIRouter(tags=["mcp"])


@router.get("/mcp")
def mcp_discovery():
    return {
        "name": "hub-mcp",
        "protocolVersion": MCP_PROTOCOL_VERSION,
        "url": get_hub_mcp_url(),
        "tools": [t["name"] for t in HUB_MCP_TOOLS],
    }


@router.post("/mcp")
async def mcp_jsonrpc_endpoint(request: Request):
    try:
        body: Any = await request.json()
    except Exception:
        raise HTTPException(400, "Invalid JSON-RPC payload")
    if not isinstance(body, dict):
        raise HTTPException(400, "JSON-RPC payload must be an object")

    status_code, resp = await handle_mcp_jsonrpc(body)
    if resp is None:
        return Response(status_code=status_code)
    return JSONResponse(content=resp, status_code=status_code)


@router.delete("/mcp")
def mcp_close():
    return {"ok": True}


@router.get("/api/mcp/info")
def get_mcp_info():
    return {
        "name": "hub-mcp",
        "url": get_hub_mcp_url(),
        "protocol_version": MCP_PROTOCOL_VERSION,
        "tools": HUB_MCP_TOOLS,
    }


@router.post("/api/mcp/register-clis")
def register_mcp_clis():
    return register_hub_mcp_in_clis()
