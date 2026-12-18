from django.test import Client
from trace import staff


def staff_headers():
    client = Client()
    headers = {}
    for role, (_, name, site) in staff.JOBS.items():
        code = staff.issue(role, role, name, site)
        token = client.post("/api/v1/staff/login", {"code":code},content_type="application/json").json()["token"]
        headers[role] = {"HTTP_AUTHORIZATION": "Bearer "+token}
    for role in staff.MANAGERS:
        headers[role] = {"HTTP_X_DEMO_ROLE":role, "HTTP_X_CONSOLE_KEY":staff.console_key()}
    return headers
