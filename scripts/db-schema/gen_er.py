import re, glob, sys, json, os
sys.stdout.reconfigure(encoding='utf-8')
MODEL, OUT = sys.argv[1], sys.argv[2]
ents = {}
base = []
for f in sorted(glob.glob(os.path.join(MODEL, '*.java'))):
    s = open(f, encoding='utf-8').read()
    name = os.path.basename(f)[:-5]
    if '@Entity' not in s and 'MappedSuperclass' not in s:
        continue
    t = re.search(r'@Table\(\s*name\s*=\s*"([^"]+)"', s)
    ext = re.search(r'class \w+ extends (\w+)', s)
    cols = []
    for m in re.finditer(r'((?:@\w+(?:\([^;]*?\))?\s*)*)(?:private|protected)\s+([\w<>, .]+?)\s+(\w+)\s*(?:=[^;]*)?;', s):
        ann, typ, fld = m.groups()
        if 'static' in typ or '@Transient' in ann:
            continue
        typ = typ.strip()
        col = re.search(r'@Column\(([^)]*)\)', ann)
        cn = re.search(r'name\s*=\s*"([^"]+)"', col.group(1)) if col else None
        jc = re.search(r'@JoinColumn\(\s*name\s*=\s*"([^"]+)"', ann)
        nullable = not (col and 'nullable = false' in col.group(1)) and not (jc and 'nullable = false' in ann)
        if '@Id' in ann:
            nullable = False
        uniq = bool(col and 'unique = true' in col.group(1))
        snake = re.sub(r'(?<!^)(?=[A-Z])', '_', fld).lower()
        cols.append(dict(field=fld, type=typ, column=(jc.group(1) if jc else cn.group(1) if cn else snake),
                         pk='@Id' in ann, fk=bool(jc), unique=uniq, nullable=nullable))
    if '@MappedSuperclass' in s:
        base = cols
        continue
    ents[name] = dict(table=t.group(1) if t else name.lower(), cols=cols,
                      base=bool(ext and ext.group(1) == 'BaseAuditableEntity'))
for e in ents.values():
    if e['base']:
        e['cols'] = e['cols'] + [dict(c, inherited=True) for c in base]

# Mantıksal ilişkiler: (ebeveyn, çocuk, alan, açıklama)
REL = [
    ('DiningTable', 'TableCheck', 'tableId', 'masada açılır'),
    ('TableCheck', 'CheckItem', 'checkId', 'kalemleri'),
    ('TableCheck', 'CheckPayment', 'checkId', 'ödemeleri'),
    ('TableCheck', 'FiscalDocument', 'checkId', 'mali belgesi'),
    ('TableCheck', 'ApprovalRequest', 'checkId', 'iptal-ikram-indirim talebi'),
    ('Recipe', 'CheckItem', 'recipeId', 'sipariş edilen ürün'),
    ('Recipe', 'SalesRecord', 'recipeId', 'satılan ürün'),
    ('Recipe', 'RecipeIngredient', 'recipe', 'malzemeleri'),
    ('InventoryItem', 'RecipeIngredient', 'inventoryItem', 'kullanılan stok'),
    ('InventoryItem', 'StockTransaction', 'item', 'stok hareketleri'),
    ('InventoryItem', 'Expense', 'inventoryItemId', 'tedarik - alış faturası'),
    ('Expense', 'ExpensePayment', 'expenseId', 'ödemeleri'),
    ('AppUser', 'RefreshToken', 'userId', 'oturumları'),
    ('AppUser', 'DeviceToken', 'username', 'cihazları (push)'),
    ('AppUser', 'NotificationRead', 'username', 'okuduğu bildirimler'),
    ('AppUser', 'ChatReadState', 'username', 'sohbet okunma durumu'),
    ('Notification', 'NotificationRead', 'notificationId', 'okunma kayıtları'),
    ('ChatMessage', 'ChatReadState', 'lastReadMessageId', 'son okunan mesaj'),
    ('Printer', 'PrintJob', 'printerId', 'yazdırma işleri'),
]
OPTIONAL = {('TableCheck', 'ApprovalRequest'), ('InventoryItem', 'Expense')}
json.dump(dict(entities=ents, relations=REL), open(os.path.join(OUT, 'schema.json'), 'w', encoding='utf-8'),
          ensure_ascii=False, indent=1)


def fk_fields(name):
    return {f for p, c, f, d in REL if c == name and f != 'username'}


def mtype(t):
    t = re.sub(r'<.*>', '', t)
    m = {'String': 'varchar', 'Long': 'bigint', 'Integer': 'int', 'int': 'int', 'BigDecimal': 'decimal',
         'LocalDateTime': 'timestamp', 'LocalDate': 'date', 'Boolean': 'boolean', 'boolean': 'boolean'}
    return m.get(t, 'bigint' if t in ents else t.lower())


def block(name, keep=None):
    e = ents[name]
    lines = [f'  {name} {{']
    fks = fk_fields(name)
    for c in e['cols']:
        if c.get('inherited'):
            continue
        isfk = (c['fk'] or c['field'] in fks) and not c['pk']
        if keep is not None and not (c['pk'] or isfk or c['field'] in keep):
            continue
        key = 'PK' if c['pk'] else 'FK' if isfk else 'UK' if c['unique'] else ''
        lines.append(f"    {mtype(c['type'])} {c['column']} {key}".rstrip())
    if e['base'] and keep is None:
        lines.append('    timestamp created_at')
        lines.append('    boolean is_deleted')
    lines.append('  }')
    return '\n'.join(lines)


def rels(names):
    out = []
    for p, c, f, d in REL:
        if p in names and c in names:
            card = '|o--o{' if (p, c) in OPTIONAL else '||--o{'
            out.append(f'  {p} {card} {c} : "{d}"')
    return out


DOMAINS = {
    'satis': (['DiningTable', 'TableCheck', 'CheckItem', 'CheckPayment', 'FiscalDocument', 'ApprovalRequest',
               'SalesRecord', 'Recipe', 'Printer', 'PrintJob'],
              {'number', 'area', 'capacity', 'checkNo', 'status', 'guestCount', 'totalAmount', 'vatAmount',
               'discountAmount', 'compAmount', 'openedBy', 'openedAt', 'closedAt', 'productName', 'quantity',
               'unitPrice', 'lineTotal', 'comp', 'method', 'amount', 'paidAt', 'voided', 'type', 'documentNo',
               'total', 'name', 'salePrice', 'vatRate', 'priceApproved', 'orderNo', 'totalPrice', 'unitCost',
               'totalCost', 'soldAt', 'paymentMethod', 'summary', 'requestedBy', 'decidedBy', 'reason',
               'station', 'connection', 'title', 'attempts'}),
    'stok': (['InventoryItem', 'RecipeIngredient', 'Recipe', 'StockTransaction', 'Supplier', 'Expense'],
             {'name', 'category', 'currentStock', 'minStock', 'unit', 'unitCost', 'barcode', 'supplier', 'amount',
              'salePrice', 'portions', 'vatRate', 'priceApproved', 'type', 'quantity', 'totalAmount', 'reason',
              'recordedBy', 'timestamp', 'referenceType', 'referenceId', 'balanceAfter', 'documentNo',
              'contactPerson', 'phone', 'taxNumber', 'paymentTermDays', 'title', 'status', 'purchaseQuantity',
              'deliveredQuantity'}),
    'muhasebe': (['Expense', 'ExpensePayment', 'AccountingPeriod', 'CashClosing', 'BusinessProfile'], None),
    'kullanici': (['AppUser', 'RefreshToken', 'DeviceToken', 'AuditLog', 'IdempotencyRecord', 'Notification',
                   'NotificationRead', 'ChatMessage', 'ChatReadState'], None),
}
for key, (names, keep) in DOMAINS.items():
    body = ['erDiagram'] + rels(names) + [block(n, keep) for n in names]
    open(os.path.join(OUT, f'{key}.mmd'), 'w', encoding='utf-8').write('\n'.join(body) + '\n')

allrel = rels(list(ents))
lone = [n for n in ents if not any(n in (p, c) for p, c, *_ in REL)]
body = ['erDiagram'] + allrel + [f'  {n} {{\n    bigint id PK\n  }}' for n in lone]
open(os.path.join(OUT, 'genel.mmd'), 'w', encoding='utf-8').write('\n'.join(body) + '\n')
print(len(ents), 'tablo;', len(REL), 'ilişki; bağımsız:', ', '.join(lone))
