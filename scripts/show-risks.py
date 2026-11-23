"""Print the console's current mission risks (local API)."""
import json, urllib.request
m = json.load(urllib.request.urlopen('http://127.0.0.1:4310/api/mission'))
print('published', m.get('published'))
for item in m.get('risks', []):
    print(item['severity'].ljust(8), item['audience'].ljust(9), item['title'])
