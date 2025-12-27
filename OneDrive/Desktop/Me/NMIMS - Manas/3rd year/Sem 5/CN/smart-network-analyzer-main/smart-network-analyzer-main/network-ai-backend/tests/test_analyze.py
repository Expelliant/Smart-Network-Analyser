from fastapi.testclient import TestClient
from main import app

client = TestClient(app)


def test_analyze_endpoint():
    payload = {
        "latency": 120,
        "bandwidth": 8,
        "packetLoss": 2.5,
        "jitter": 15,
        "history": [{"latency": 110, "bandwidth": 9, "packetLoss": 1.8, "jitter": 12}, {"latency": 120, "bandwidth": 8, "packetLoss": 2.5, "jitter": 15}]
    }
    r = client.post('/analyze', json=payload)
    assert r.status_code == 200
    data = r.json()
    assert 'score' in data
    assert isinstance(data['score'], int)
    assert 0 <= data['score'] <= 100
    assert 'breakdown' in data and isinstance(data['breakdown'], dict)
    assert set(data['breakdown'].keys()) >= set(['latency','bandwidth','packetLoss','jitter'])
