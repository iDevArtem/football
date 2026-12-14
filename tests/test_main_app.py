# tests/test_main_app.py
from fastapi.testclient import TestClient
from app.main import app


def test_api_unauthorized():
    client = TestClient(app)
    response = client.get("/auth/me")
    assert response.status_code == 401
