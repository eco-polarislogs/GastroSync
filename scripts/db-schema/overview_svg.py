# Genel bakış ER şeması: 28 tablo, 5 alan grubu, mantıksal ilişkiler (SVG)
import json, sys, os
D = sys.argv[1]
sch = json.load(open(os.path.join(D, 'schema.json'), encoding='utf-8'))
ents, REL = sch['entities'], sch['relations']
W, H = 1200, 790
BW, BH = 168, 40
GROUPS = [
    ('Satış, masa ve adisyon', 15, 15, 585, 400, '#ecfdf5', '#047857'),
    ('Reçete ve stok', 615, 15, 570, 400, '#fefce8', '#a16207'),
    ('Kullanıcı ve güvenlik', 15, 430, 585, 225, '#eff6ff', '#1d4ed8'),
    ('Muhasebe ve kasa', 615, 430, 570, 225, '#fdf2f8', '#be185d'),
    ('Bildirim, sohbet ve yazdırma', 15, 670, 1170, 105, '#f8fafc', '#475569'),
]
POS = {
    'DiningTable': (40, 60), 'TableCheck': (230, 60), 'ApprovalRequest': (420, 60),
    'CheckPayment': (40, 180), 'FiscalDocument': (420, 180),
    'CheckItem': (230, 300), 'SalesRecord': (420, 300),
    'Supplier': (1000, 60), 'RecipeIngredient': (820, 175), 'InventoryItem': (1000, 175),
    'Recipe': (640, 300), 'StockTransaction': (820, 300),
    'AppUser': (230, 480), 'RefreshToken': (40, 480), 'DeviceToken': (40, 580),
    'AuditLog': (420, 480), 'IdempotencyRecord': (420, 580),
    'AccountingPeriod': (640, 480), 'ExpensePayment': (820, 480), 'Expense': (1000, 480),
    'CashClosing': (640, 580), 'BusinessProfile': (820, 580),
    'Notification': (40, 720), 'NotificationRead': (230, 720), 'ChatReadState': (420, 720),
    'ChatMessage': (610, 720), 'Printer': (820, 720), 'PrintJob': (1000, 720),
}
CURVE = {('Recipe', 'CheckItem'): (470, 400), ('AppUser', 'ChatReadState'): (360, 690)}
assert set(POS) == set(ents), set(ents) ^ set(POS)


def clipbox(n, tx, ty):
    cx, cy = POS[n][0] + BW / 2, POS[n][1] + BH / 2
    dx, dy = tx - cx, ty - cy
    t = min((BW / 2) / abs(dx) if dx else 1e9, (BH / 2) / abs(dy) if dy else 1e9)
    return cx + dx * t, cy + dy * t


def center(n):
    return POS[n][0] + BW / 2, POS[n][1] + BH / 2


out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="Segoe UI, Arial, sans-serif">',
       '<defs><marker id="many" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="12" markerHeight="12" orient="auto">'
       '<path d="M11,6 L1,1 M11,6 L1,11 M11,6 L1,6" stroke="#334155" stroke-width="1.3" fill="none"/></marker>'
       '<marker id="one" viewBox="0 0 12 12" refX="1" refY="6" markerWidth="12" markerHeight="12" orient="auto">'
       '<path d="M4,1 L4,11 M7,1 L7,11" stroke="#334155" stroke-width="1.3"/></marker></defs>',
       f'<rect width="{W}" height="{H}" fill="#ffffff"/>']
for title, x, y, w, h, fill, stroke in GROUPS:
    out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="12" fill="{fill}" stroke="{stroke}" stroke-width="1.2"/>')
    out.append(f'<text x="{x + 14}" y="{y + 24}" font-size="15" font-weight="700" fill="{stroke}">{title}</text>')
for p, c, f, d in REL:
    ctrl = CURVE.get((p, c))
    if ctrl:
        x1, y1 = clipbox(p, *ctrl); x2, y2 = clipbox(c, *ctrl)
        out.append(f'<path d="M{x1:.1f},{y1:.1f} Q{ctrl[0]},{ctrl[1]} {x2:.1f},{y2:.1f}" fill="none" stroke="#334155" stroke-width="1.3" marker-start="url(#one)" marker-end="url(#many)"/>')
    else:
        x1, y1 = clipbox(p, *center(c)); x2, y2 = clipbox(c, *center(p))
        out.append(f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="#334155" stroke-width="1.3" marker-start="url(#one)" marker-end="url(#many)"/>')
for n, (x, y) in POS.items():
    tbl = ents[n]['table']
    ncol = len(ents[n]['cols'])
    out.append(f'<rect x="{x}" y="{y}" width="{BW}" height="{BH}" rx="6" fill="#ffffff" stroke="#0f172a" stroke-width="1"/>')
    out.append(f'<text x="{x + BW / 2}" y="{y + 17}" text-anchor="middle" font-size="13" font-weight="700" fill="#0f172a">{n}</text>')
    out.append(f'<text x="{x + BW / 2}" y="{y + 32}" text-anchor="middle" font-size="10.5" fill="#475569">{tbl} · {ncol} kolon</text>')
# açıklama
lx, ly = 640, 395
out.append(f'<line x1="{lx}" y1="{ly}" x2="{lx + 60}" y2="{ly}" stroke="#334155" stroke-width="1.3" marker-start="url(#one)" marker-end="url(#many)"/>')
out.append(f'<text x="{lx + 70}" y="{ly + 4}" font-size="11.5" fill="#334155">bire-çok ilişki (bir kayıt ↔ çok kayıt)</text>')
out.append('</svg>')
open(os.path.join(D, 'db-genel.svg'), 'w', encoding='utf-8').write('\n'.join(out))
print('ok')
