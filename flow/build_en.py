"""Build the English structure of the 03-console copy flow from the stable Hebrew snapshot.

Output: flow/en-nodes.json = {node_id: {field: value}} for every node whose behaviour depended on Hebrew.
Values may contain placeholders that the console fills on "Publish to agent" (server/publish.ts):
  «SN1» / «SP1»   regex alternation of the standby's name tokens (first and last name)
  «ALLSB»         all standby name tokens
  «DOC_TITLES»    alternation of the published document titles (for the history extractor)
Data nodes (roster, mission package) are produced by the console at publish time, not here.

Run: python3 flow/build_en.py   (asserts that no Hebrew is left in the converted nodes)
"""
import json, os, re

HERE = os.path.dirname(os.path.abspath(__file__))
SNAP = os.path.join(HERE, '..', 'snapshots', 'stable-2026-11-22', 'flow-03-console-982efe25.json')
d = json.load(open(SNAP)); d = d.get('data', d)
N = {n['id']: n for n in d['nodes']}
HEB = re.compile(r'[֐-׿]')
DATA_NODES = {'CSVtoData-092ij', 'CSVtoData-8s2ov', 'Prompt-wkq6m'}

# Standby name tokens (Hebrew prefixes ו ב ל מ ש ה כ were part of the word); replaced by placeholders.
NAME_SUBS = [
    (r'(?:החלפ|מחליף|(?<![א-ת])[ובלמשהכ]{0,3}(?:אדלר|נועה|רוזן|גיל)(?![א-ת]))', r'(?:[Rr]eplac|«ALLSB»)'),
    (r'(?<![א-ת])[ובלמשהכ]{0,3}(?:אדלר|נועה)(?![א-ת])', '«SN1»'),
    (r'(?<![א-ת])[ובלמשהכ]{0,3}(?:רוזן|גיל)(?![א-ת])', '«SP1»'),
]
PEND_HE = r'(?:עדכון מעמדת הפיקוד:[ \t]*)?המפקד אישר[^.\x0a]*?(?:החלפה|מחליף)[^.\x0a]*\.[ \t]*(?:עדיין[ \t]+)?ממתינים לאישור (?:ה)?הגעה[^.\x0a]*\.'
PEND_EN = (r'(?:Update from Mission Command:[ \t]*)?The commander (?:has )?approved[^.\x0a]*?replacement[^.\x0a]*\.[ \t]*'
           r'(?:We\'re |We are )?(?:still )?(?:[Aa]waiting|[Ww]aiting (?:for|on)) (?:the |an )?arrival confirmation[^.\x0a]*\.')
CANON_HE, CANON_EN = 'המפקד אישר מחליף. ממתינים לאישור הגעה.', 'The commander approved a replacement. Awaiting arrival confirmation.'

# Ordered literal replacements (longest / most specific first).
SUBS = [
    (PEND_HE, PEND_EN),
    (re.escape(CANON_HE).replace('\\ ', ' '), re.escape(CANON_EN).replace('\\ ', ' ')),
    (CANON_HE, CANON_EN),
    (r'(?:הקפצה|יומן תדריך\n|החלטת מפקד\n)', r'(?:Standby call-up|Briefing log\n|Commander decision\n)'),
    ('סוג: החלטת מפקד', 'Type: Commander decision'),
    ('סוג: יומן תדריך', 'Type: Briefing log'),
    ('סוג: הקפצה מכוננות', 'Type: Standby call-up'),
    ('סוג: הקפצה', 'Type: Standby call-up'),
    ('סוג: סינון', 'Type: Filter'),
    ('סוג: ', 'Type: '),
    ('החלטת מפקד:', 'COMMANDER DECISION:'),
    ('הקפצת כונן:', 'STANDBY CALL-UP:'),
    ('אישור הגעה:', 'ARRIVAL CONFIRMATION:'),
    ('בקשה לאישור', 'REQUEST FOR APPROVAL'),
    ('שאלה פתוחה', 'OPEN QUESTION'),
    ('תשובה: ', 'Answer: '),
    ('(?:זמן|החליט)', '(?:Time|Decided by)'),
    ('סטטוס:', 'Status:'),
    ('(?:נדחה|נענתה)', '(?:[Rr]ejected|[Aa]nswered)'),
    ('אישור הגעה', '[Aa]rrival confirmed'),
    ('אושר', '[Aa]pproved'),
    (r'\[המחליף\]', r'\[the replacement\]'),
]

EXPLICIT = {
    ('ParserComponent-37nwr', 'pattern'):
        'Name: {name} | Role: {role} | Mission: {mission_id} | Line: {line} | Access: {access} | Aircraft: {aircraft} | '
        'Callsign: {callsign} | Crew partner: {crew_partner} | Formation lead: {formation_lead} | Report time: {report_time} | '
        'Report location: {report_location} | Crew key (machine records only, never read aloud): {crew_key}',
    ('ParserComponent-o2rac', 'pattern'): '[Document: {doc_title} | {doc_id} | version {version}]\n{content}',
    ('Prompt-turnlog', 'template'): 'Type: Briefing log\nTime: {t}\nCrew: {who}\nQuestion: {q}\nAnswer: {a}',
    ('Prompt-decrec', 'template'): 'Type: Commander decision\nTime: {t}\nDecided by: {who}\nCOMMANDER DECISION: ⟦{owner}⟧ {rest}',
    ('Prompt-callrec', 'template'): 'Type: Standby call-up\nTime: {t}\nCalled up by: {who}\n{line}',
    ('ConditionalRouter-ident', 'false_case_message'): "I couldn't verify your identity. Please say your four-digit PIN again.",
    ('ConditionalRouter-reply', 'false_case_message'):
        "I couldn't match that decision to an open request, so it wasn't recorded. Please repeat the decision and the request it refers to.",
    ('RegexExtractor-decstatus', 'pattern'): r'(?<=Status: )[A-Za-z]+(?: [A-Za-z]+)*',
    ('Prompt-ctxsrc', 'template'):
        'Type: Filter\nOnly your open requests and the decisions written on them after they were opened are shown here. '
        'A closed request is history, not an update; do not conclude from it that a new request was already handled.\n{u}',
    ('RegexExtractor-history', 'pattern'):
        r'(?i)according to (?:the |your )?(«DOC_TITLES»)(?![\s\S]*according to (?:the |your )?\1)',
    # v2 identity = <first name>::<PIN>::<line> (line decides the access level through the roster rows)
    ('ConditionalRouter-ident', 'match_text'):
        r'^([A-Z]+-[0-9]+)\|(?:\{[^@{}:|]+::[0-9]{4}::(?:operational|civilian|personal|unknown)\}|[^@{}:|]+::[0-9]{4}::(?:operational|civilian|personal|unknown))\|(?:No matches found|\1(?:\n\1)*)\Z',
    ('ParserComponent-who', 'pattern'): '{callsign} | {name} | {role} | {line}',
    ('ParserComponent-maskjoin', 'sep'): '[the replacement]',
    ('ParserComponent-maskjoin-sp1', 'sep'): '[the replacement]',
}

out = {}
for n in d['nodes']:
    nid = n['id']
    if n['data']['type'] == 'note' or nid in DATA_NODES:
        continue
    tm = n['data'].get('node', {}).get('template', {})
    for k, v in tm.items():
        if k == 'code' or not isinstance(v, dict) or not isinstance(v.get('value'), str):
            continue
        s = v['value']
        if not HEB.search(s):
            continue
        if (nid, k) in EXPLICIT:
            new = EXPLICIT[(nid, k)]
        else:
            new = s
            for a, b in NAME_SUBS:
                new = new.replace(a, b)
            for a, b in SUBS:
                new = new.replace(a, b)
        if HEB.search(new):
            raise SystemExit(f'Hebrew left in {nid}.{k}: {new[:200]}')
        out.setdefault(nid, {})[k] = new

# Prompt
out.setdefault('Prompt-wkq6m', {})['template'] = open(os.path.join(HERE, 'prompt-en.txt')).read()
for (nid, k), v in EXPLICIT.items():
    out.setdefault(nid, {}).setdefault(k, v)

json.dump(out, open(os.path.join(HERE, 'en-nodes.json'), 'w'), ensure_ascii=False, indent=1)
for nid, f in out.items():
    for k, v in f.items():
        if nid != 'Prompt-wkq6m':
            re.compile(v.replace('«SN1»', 'Nora|Adler').replace('«SP1»', 'Grant|Ross').replace('«ALLSB»', 'Nora|Adler')
                       .replace('«DOC_TITLES»', 'weather forecast')) if any(x in k for x in ('pattern', 'match_text')) else None
print('converted', sum(len(f) for f in out.values()), 'fields in', len(out), 'nodes')
