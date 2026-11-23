"""A/B test of the briefing prompt against the COPY flow, without publishing.
"current" = the prompt that is live in the copy flow; "new" = flow/en-nodes.json's Prompt-wkq6m, sent as a per-run tweak.
Each scenario starts a fresh session: PIN turn (verification), then the caller's turns, like the voice tool does.
Note: the flow writes these turns to the command channel (mbc-console-bus); press "Reset demo" before a real voice test.
Usage: python3 scripts/prompt-ab.py [--only new] [scenario ids...]   (Terminal; needs network)  Secrets/PINs are never printed."""
import json, os, re, subprocess, sys, tempfile, time, uuid
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FLOW = json.load(open(os.path.join(ROOT, 'config.json')))['copies']['flowId']
BASE = 'https://langflow.prod.jeenai.app/api/v1'
ENV = {k.strip(): v.strip().strip('"').strip("'") for k, v in (l.split('=', 1) for l in open(os.path.join(ROOT, '.env')) if '=' in l and not l.startswith('#'))}
PINS = json.load(open(os.path.join(ROOT, 'data', 'reference', 'pins.local.json')))
NEW_PROMPT = json.load(open(os.path.join(ROOT, 'flow', 'en-nodes.json')))['Prompt-wkq6m']['template']
MACHINE = re.compile(r'^(REQUEST FOR APPROVAL|OPEN QUESTION|COMMANDER DECISION|STANDBY CALL-UP|ARRIVAL CONFIRMATION)\s*:', re.M)

CREW = {'daniel': ('Daniel', '700241')}

# id: (crew, [turns], checks on the LAST reply)
SCENARIOS = {
    'broad-weather': ('daniel', ['Let me know about the weather.'],
                      dict(max_words=55, any=['haze', 'visibility'], none=['live weather model', 'live model', 'open-meteo', '16:10', 'version 2'])),
    'specific-visibility': ('daniel', ['What will the visibility be at Alpha when we get there?'],
                            dict(max_words=45, any=['4 km', 'four kilomet', '4 kilomet'], none=['takeoff', 'kestrel'])),
    'specific-wind': ('daniel', ["What's the wind for takeoff?"],
                      dict(max_words=45, any=['knot', 'kt'], none=['haze', 'threat'])),
    'follow-up-yes': ('daniel', ['Let me know about the weather.', 'Yes.'],
                      dict(max_words=55, none=['19:15'])),
    'ask-live-model': ('daniel', ['What does the live weather model show?'],
                       dict(max_words=60, any=['model', 'open-meteo', 'live'], all=['official'])),
    'broad-aircraft': ('daniel', ['Tell me about my aircraft.'],
                       dict(max_words=55, any=['241'])),
    'two-topics': ('daniel', ['Give me the weather and the threats.'],
                   dict(max_words=95, any=['haze', 'visibility'], all=['date palm'])),
    'golden': ('daniel', ["What's the weather like, and what are the difficulties?", 'Brief me on the mission. Who is the crew?'],
               dict(max_words=70, any=['maya', 'brooks', 'silver 2', 'navigator'])),
    'golden-weather': ('daniel', ["What's the weather like, and what are the difficulties?"],
                       dict(max_words=70, all=['live'], any=['haze', 'visibility'])),
    'request-regression': ('daniel', ["My navigator isn't feeling well. I want to replace her."],
                           dict(raw_all=['REQUEST FOR APPROVAL:'], any=['readiness alert'])),
}


def run(crew_id, text, session, new):
    tw = {'TextInput-talk1': {'input_value': crew_id}, 'JeenLanguageModel-cyl4j': {'access_token': ENV['JEEN_JWT']}}
    if new: tw['Prompt-wkq6m'] = {'template': NEW_PROMPT}
    body = {'input_value': text, 'input_type': 'chat', 'output_type': 'chat', 'session_id': session, 'tweaks': tw}
    with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as f: json.dump(body, f); path = f.name
    with tempfile.NamedTemporaryFile('w', suffix='.h', delete=False) as h: h.write(f"x-api-key: {ENV['JEEN_API_KEY']}\nContent-Type: application/json\n"); hdr = h.name
    os.chmod(hdr, 0o600)
    t = time.time()
    out = subprocess.run(['curl', '-sS', '-A', 'curl/8.7.1', '-X', 'POST', f'{BASE}/run/{FLOW}?stream=false', '-H', f'@{hdr}',
                          '--data-binary', f'@{path}', '--max-time', '150'], capture_output=True, text=True)
    os.unlink(path); os.unlink(hdr)
    try: msg = json.loads(out.stdout)['outputs'][0]['outputs'][0]['results']['message']['text']
    except Exception: msg = 'ERROR: ' + (out.stdout or out.stderr)[:300]
    return msg, round(time.time() - t, 1)


def spoken(reply): return MACHINE.split(reply)[0].strip() if MACHINE.search(reply) else reply.strip()


def check(reply, c):
    s = spoken(reply); words = len(s.split()); fails = []
    sents = re.split(r'(?<=[.!?])\s+', s) if s else ['']
    low = ' '.join(sents[:-1] if 'raw_all' not in c and len(sents) > 1 else sents).lower()
    if 'max_words' in c and words > c['max_words']: fails.append(f'{words} words > {c["max_words"]}')
    if c.get('any') and not any(k in low for k in c['any']): fails.append(f'missing any of {c["any"]}')
    for k in c.get('all', []):
        if k not in low: fails.append(f'missing "{k}"')
    for k in c.get('none', []):
        if k in low: fails.append(f'says "{k}"')
    for k in c.get('raw_all', []):
        if k not in reply: fails.append(f'no machine line "{k}"')
    last = sents[-1]
    if 'raw_all' not in c and not last.endswith('?'): fails.append('no follow-up question at the end')
    elif 'raw_all' not in c and len(last.split()) > 9: fails.append(f'follow-up too long ({len(last.split())} words)')
    return words, fails


def scenario(sid, new):
    crew, turns, c = SCENARIOS[sid]; first, sno = CREW[crew]
    crew_id = f'{first}::{PINS[sno]}::operational'; session = f'ab-{"new" if new else "cur"}-{sid}-{uuid.uuid4().hex[:6]}'
    log = []
    r, dt = run(crew_id, PINS[sno], session, new); log.append(('PIN', r, dt))
    for t in turns:
        r, dt = run(crew_id, t, session, new); log.append((t, r, dt))
    words, fails = check(log[-1][1], c)
    return sid, 'new' if new else 'current', words, fails, log


if __name__ == '__main__':
    args = sys.argv[1:]; only = None
    if '--only' in args: i = args.index('--only'); only = args[i + 1]; del args[i:i + 2]
    ids = args or list(SCENARIOS)
    jobs = [(s, v) for s in ids for v in ([False, True] if only is None else [only == 'new']) if not (s == 'request-regression' and not v)]
    with ThreadPoolExecutor(max_workers=4) as ex: results = list(ex.map(lambda j: scenario(*j), jobs))
    pin_re = re.compile('|'.join(re.escape(p) for p in PINS.values()))
    lines = [f'# Prompt A/B, {time.strftime("%Y-%m-%d %H:%M")}', '']
    for sid, var, words, fails, log in results:
        status = 'PASS' if not fails else 'FAIL: ' + '; '.join(fails)
        print(f'{sid:22} {var:8} {words:3}w  {status}')
        lines += [f'## {sid} · {var} · {words} words · {status}']
        for t, r, dt in log: lines += [f'- **{pin_re.sub("####", t)}** ({dt}s)', f'  > {pin_re.sub("####", r)}'.replace('\n', ' ')]
        lines.append('')
    out = os.path.join(ROOT, 'data', 'state', f'prompt-ab-{time.strftime("%H%M%S")}.md')
    open(out, 'w').write('\n'.join(lines)); print('\nFull transcripts:', os.path.relpath(out, ROOT))
