# -*- coding: utf-8 -*-
import json
import os
import re
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, SCRIPT_DIR)

from data_v33_emoji_egyptian import EGYPTIAN_EMOJI_MOVIES
from data_v33_football import FOOTBALL_V33
from data_v33_careers import FOOTBALL_CAREERS_V33
from data_v33_movies import MOVIES_V33
from data_v33_audio import AUDIO_MYSTERY_V33
from data_v33_general import GENERAL_V33
from data_v33_history import HISTORY_V33
from data_v33_geography import GEOGRAPHY_V33
from data_v33_reversed import REVERSED_WORDS_V33
from data_v33_singers import SINGERS_V33
from data_v33_religious import RELIGIOUS_V33
from data_v33_rest import RIDDLES_V33, PROVERBS_V33, DESCRIPTION_V33, CHALLENGES_V33
from data_v33_topup_a import (
    FOOTBALL_TOPUP, CAREERS_TOPUP, MOVIES_TOPUP, GENERAL_TOPUP,
    RELIGIOUS_TOPUP, GEOGRAPHY_TOPUP, HISTORY_TOPUP
)
from data_v33_topup_b import (
    AUDIO_TOPUP, RIDDLES_TOPUP, EXTRA_RIDDLES, PROVERBS_TOPUP,
    DESCRIPTION_TOPUP, CHALLENGES_TOPUP
)

QUESTIONS_PATH = os.path.join(SCRIPT_DIR, '..', 'src', 'data', 'questions.json')

with open(QUESTIONS_PATH, 'r', encoding='utf-8') as f:
    data = json.load(f)

def norm_text(t: str) -> str:
    t = t.strip().lower()
    t = re.sub(r'[\u064B-\u065F\u0670]', '', t)
    t = re.sub(r'\s+', ' ', t)
    return t

# 1. Remove ALL old emoji_movies questions & update category name/description
data['questions'] = [q for q in data['questions'] if (q.get('categoryId') or q.get('category')) != 'emoji_movies']
for c in data['categories']:
    if c['id'] == 'emoji_movies':
        c['name'] = 'خمن الفيلم المصري بالإيموجي 🎬'
        c['description'] = 'خمن اسم الفيلم المصري من الإيموجي (تظهر على شاشة اللاعبين!)'

existing_ids = {q['id'] for q in data['questions']}
existing_norms = {norm_text(q['question']) for q in data['questions']}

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
        clean_opts = [o.strip() for o in options]
        clean_ans = ans.strip()
        if clean_ans not in clean_opts:
            matched = False
            for idx, opt in enumerate(clean_opts):
                if opt in clean_ans or clean_ans in opt:
                    clean_opts[idx] = clean_ans
                    matched = True
                    break
            if not matched:
                raise AssertionError(f"Answer '{ans}' not in options {options} for {qid}")
        obj["options"] = clean_opts
    return obj

BATCHES = {
    'emoji_movies': EGYPTIAN_EMOJI_MOVIES,
    'football': FOOTBALL_V33 + FOOTBALL_TOPUP,
    'football_careers': FOOTBALL_CAREERS_V33 + CAREERS_TOPUP,
    'movies': MOVIES_V33 + MOVIES_TOPUP,
    'audio_mystery': AUDIO_MYSTERY_V33 + AUDIO_TOPUP,
    'general': GENERAL_V33 + GENERAL_TOPUP,
    'history': HISTORY_V33 + HISTORY_TOPUP,
    'geography': GEOGRAPHY_V33 + GEOGRAPHY_TOPUP,
    'reversed_words': REVERSED_WORDS_V33,
    'egyptian_singers': SINGERS_V33,
    'religious': RELIGIOUS_V33 + RELIGIOUS_TOPUP,
    'riddles': RIDDLES_V33 + RIDDLES_TOPUP + EXTRA_RIDDLES,
    'music_proverbs': PROVERBS_V33 + PROVERBS_TOPUP,
    'description_guess': DESCRIPTION_V33 + DESCRIPTION_TOPUP,
    'challenges': CHALLENGES_V33 + CHALLENGES_TOPUP,
}

added_counts = {}
for cat_id, items in BATCHES.items():
    added = 0
    idx = 1
    prefix = cat_id[:4]
    for item in items:
        q_text, ans, diff, hint, options = item
        n = norm_text(q_text)
        if n in existing_norms:
            continue
        while f"{prefix}_v33_{idx:03d}" in existing_ids:
            idx += 1
        qid = f"{prefix}_v33_{idx:03d}"
        obj = make_question(qid, cat_id, q_text, ans, diff, hint, options)
        data['questions'].append(obj)
        existing_ids.add(qid)
        existing_norms.add(n)
        added += 1
        idx += 1
    added_counts[cat_id] = added

data['version'] = 33

with open(QUESTIONS_PATH, 'w', encoding='utf-8') as f:
    json.dump(data, f, ensure_ascii=False, indent=2)

print("SUCCESS! Version:", data['version'], "| Total questions:", len(data['questions']))
for k, v in added_counts.items():
    total_cat = sum(1 for q in data['questions'] if (q.get('categoryId') or q.get('category')) == k)
    print(f"  {k}: +{v} added (total: {total_cat})")
