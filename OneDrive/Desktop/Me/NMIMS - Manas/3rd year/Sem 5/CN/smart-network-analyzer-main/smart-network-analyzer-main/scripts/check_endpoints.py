import urllib.request, urllib.parse, json, sys

def fetch(url, method='GET', data=None, timeout=10):
    try:
        if data is not None:
            data = json.dumps(data).encode('utf-8')
            req = urllib.request.Request(url, data=data, headers={'Content-Type':'application/json'}, method=method)
        else:
            req = urllib.request.Request(url, method=method)
        with urllib.request.urlopen(req, timeout=timeout) as r:
            ct = r.getheader('Content-Type') or ''
            body = r.read().decode('utf-8', 'replace')
            return (r.getcode(), ct, body)
    except Exception as e:
        return ('ERROR', str(e), None)

print('Checking backend /realmetrics...')
code, ct, body = fetch('http://127.0.0.1:8000/realmetrics')
print('backend:', code)
if code == 200 and body:
    try:
        j = json.loads(body)
        print('backend JSON keys:', list(j.keys()))
    except Exception:
        print('backend text:', body[:300])
else:
    print('backend error:', ct)

print('\nChecking frontend root on 5173...')
code, ct, body = fetch('http://127.0.0.1:5173/')
print('frontend:', code)
if code == 200 and body:
    print('frontend content preview:', body[:400].replace('\n',' '))
else:
    print('frontend error:', ct)

print('\nPosting a short chat test to /chat')
post = {'question':'What is the current network status?','context':'{}','num_predict':50,'timeout':10}
code, ct, body = fetch('http://127.0.0.1:8000/chat', method='POST', data=post, timeout=15)
print('chat POST:', code)
if code == 200 and body:
    try:
        j = json.loads(body)
        print('chat response keys:', list(j.keys()))
        print('answer preview:', (j.get('answer') or j.get('text') or '')[:400])
        fid = j.get('full_id')
        if fid:
            print('\nFetching full text for id', fid)
            c2, ct2, b2 = fetch(f'http://127.0.0.1:8000/chat/full/{fid}')
            print('full fetch status:', c2)
            if c2 == 200:
                try:
                    jj = json.loads(b2)
                    print('full text preview:', (jj.get('text') or '')[:800])
                except Exception:
                    print('full body:', b2[:800])
            else:
                print('full fetch error:', ct2)
    except Exception as e:
        print('chat parse error:', e, 'body:', body)
else:
    print('chat post error:', ct)
