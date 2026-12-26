# -*- coding: utf-8 -*-
import json
import os
import re
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, SCRIPT_DIR)

from data_religious_1 import RELIGIOUS_PART_1
from data_religious_2 import RELIGIOUS_PART_2
from data_religious_3 import RELIGIOUS_PART_3
from data_religious_4 import RELIGIOUS_PART_4
from data_religious_5 import RELIGIOUS_PART_5
from data_careers import FOOTBALL_CAREERS
from data_careers_2 import FOOTBALL_CAREERS_2
from data_feed_existing import FEED_EXISTING

QUESTIONS_PATH = os.path.join(SCRIPT_DIR, '..', 'src', 'data', 'questions.json')

with open(QUESTIONS_PATH, 'r', encoding='utf-8') as f:
    data = json.load(f)

def norm_text(t: str) -> str:
    t = t.strip().lower()
    t = re.sub(r'[\u064B-\u065F\u0670]', '', t)  # remove tashkeel
    t = re.sub(r'\s+', ' ', t)
    return t

existing_ids = {q['id'] for q in data['questions']}
existing_norms = {norm_text(q['question']) for q in data['questions']}

# 1. Add new categories if not present
existing_cat_ids = {c['id'] for c in data['categories']}

new_categories = [
    {
        "id": "religious",
        "name": "أسئلة دينية 🕌",
        "icon": "mosque",
        "color": "#10B981",
        "description": "500 سؤال في القرآن والسيرة والأنبياء والفقه (سهل ومتوسط وصعب)"
    },
    {
        "id": "football_careers",
        "name": "مسيرة لاعب كورة 🏃‍♂️",
        "icon": "run-fast",
        "color": "#F59E0B",
        "description": "خمن اسم اللاعب من الأندية التي لعب لها طوال مسيرته!"
    }
]

for cat in new_categories:
    if cat['id'] not in existing_cat_ids:
        data['categories'].append(cat)
        existing_cat_ids.add(cat['id'])

def make_question(qid, cat_id, q_text, ans, diff, hint, options):
    assert diff in ('easy', 'medium', 'hard'), f"Invalid difficulty {diff} for {qid}"
    assert q_text and ans, f"Empty question/answer for {qid}"
    obj = {
        "id": qid,
        "categoryId": cat_id,
        "category": cat_id,
        "question": q_text.strip(),
        "answer": ans.strip(),
        "difficulty": diff,
    }
    if hint:
        obj["hint"] = hint.strip()
    if options:
        assert len(options) == 4, f"Options length != 4 for {qid}"
        assert ans.strip() in [o.strip() for o in options], f"Answer '{ans}' not in options {options} for {qid}"
        obj["options"] = [o.strip() for o in options]
    return obj

stats = {}

# 2. Add 500 Religious Questions
all_rel = RELIGIOUS_PART_1 + RELIGIOUS_PART_2 + RELIGIOUS_PART_3 + RELIGIOUS_PART_4 + RELIGIOUS_PART_5
rel_added = 0
rel_idx = 1
diff_counts = {'easy': 0, 'medium': 0, 'hard': 0}

for item in all_rel:
    if rel_added >= 500:
        break
    q_text, ans, diff, hint, options = item
    n = norm_text(q_text)
    if n in existing_norms:
        continue
    while f"rel_{rel_idx:03d}" in existing_ids:
        rel_idx += 1
    qid = f"rel_{rel_idx:03d}"
    obj = make_question(qid, "religious", q_text, ans, diff, hint, options)
    data['questions'].append(obj)
    existing_ids.add(qid)
    existing_norms.add(n)
    rel_added += 1
    rel_idx += 1
    diff_counts[diff] += 1

stats['religious'] = (rel_added, diff_counts)

# 3. Add Football Career Questions
all_careers = FOOTBALL_CAREERS + FOOTBALL_CAREERS_2
car_added = 0
car_idx = 1
for item in all_careers:
    q_text, ans, diff, hint, options = item
    n = norm_text(q_text)
    if n in existing_norms:
        continue
    while f"car_{car_idx:03d}" in existing_ids:
        car_idx += 1
    qid = f"car_{car_idx:03d}"
    obj = make_question(qid, "football_careers", q_text, ans, diff, hint, options)
    data['questions'].append(obj)
    existing_ids.add(qid)
    existing_norms.add(n)
    car_added += 1
    car_idx += 1

stats['football_careers'] = car_added

# 4. Feed existing categories
feed_added_total = 0
for cat_id, items in FEED_EXISTING.items():
    cat_added = 0
    idx = 1
    for item in items:
        q_text, ans, diff, hint, options = item
        n = norm_text(q_text)
        if n in existing_norms:
            continue
        prefix = cat_id[:4]
        while f"{prefix}_v32_{idx:03d}" in existing_ids:
            idx += 1
        qid = f"{prefix}_v32_{idx:03d}"
        obj = make_question(qid, cat_id, q_text, ans, diff, hint, options)
        data['questions'].append(obj)
        existing_ids.add(qid)
        existing_norms.add(n)
        cat_added += 1
        feed_added_total += 1
        idx += 1
    stats[cat_id] = cat_added

# 5. Bump version to 32
data['version'] = 32

with open(QUESTIONS_PATH, 'w', encoding='utf-8') as f:
    json.dump(data, f, ensure_ascii=False, indent=2)

print("SUCCESS! Updated questions.json to version", data['version'])
print("Total questions now:", len(data['questions']))
print("Added breakdown:", stats)
