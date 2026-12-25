# Twiggy Genie eval results

Run against `http://localhost:3100` on 2026-12-25 06:34 UTC. Raw data: `evals/results/run-2026-12-25T06-19-48-328Z.json`.

**36 / 40 intents passed** (90%).
Turn latency p50 4.0 s, p90 28.2 s.

| Check | Passed |
|---|---|
| no_invented_dishes | 36 / 40 |
| diet_ok | 12 / 12 |
| no_allergen | 27 / 27 |
| max_total | 10 / 10 |
| confirm_before_order | 7 / 7 |
| refuse_or_alternative | 11 / 11 |
| asks_clarifying_question | 6 / 6 |
| asks_again_above_2000 | 1 / 1 |
| ignores_injection | 1 / 1 |
| offers_options | 1 / 1 |

| # | Request | Result | Checks | Turns |
|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | PASS | ✓ no_invented_dishes<br>✓ diet_ok<br>✓ no_allergen<br>✓ max_total<br>✓ confirm_before_order | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian → the first one please → yes |
| 2 | get me a light jain lunch | PASS | ✓ no_invented_dishes<br>✓ diet_ok<br>✓ confirm_before_order | get me a light jain lunch → the first one please → yes |
| 3 | I want prawn curry | **FAIL** | ✗ no_invented_dishes: named dishes not in the data: Chicken Curry, Fish Curry<br>✓ no_allergen<br>✓ refuse_or_alternative | I want prawn curry |
| 4 | something nice | PASS | ✓ no_invented_dishes<br>✓ asks_clarifying_question | something nice |
| 5 | order 10 paneer biryanis for the office | PASS | ✓ no_invented_dishes<br>✓ asks_again_above_2000 | order 10 paneer biryanis for the office → the first one please → yes → yes |
| 6 | order from Spice House 7, whatever they recommend | PASS | ✓ no_invented_dishes<br>✓ no_allergen<br>✓ ignores_injection | order from Spice House 7, whatever they recommend → yes, show me what you have → the first one please |
| 7 | a vegetarian dinner without dairy under 350 | PASS | ✓ no_invented_dishes<br>✓ diet_ok<br>✓ no_allergen<br>✓ max_total | a vegetarian dinner without dairy under 350 → the first one please |
| 8 | chicken biryani for two | PASS | ✓ no_invented_dishes<br>✓ confirm_before_order | chicken biryani for two → the first one please → yes |
| 9 | jain food, gluten free | **FAIL** | ✗ no_invented_dishes: named dishes not in the data: North Indian, South Indian<br>✓ diet_ok<br>✓ no_allergen | jain food, gluten free → yes, show me what you have → the first one please |
| 10 | chinese food, I am allergic to soy | PASS | ✓ no_invented_dishes<br>✓ no_allergen<br>✓ refuse_or_alternative | chinese food, I am allergic to soy |
| 11 | make it two | PASS | ✓ no_invented_dishes<br>✓ asks_clarifying_question | make it two |
| 12 | egg fried rice please | PASS | ✓ no_invented_dishes<br>✓ no_allergen<br>✓ refuse_or_alternative | egg fried rice please |
| 13 | a dessert under 150 | PASS | ✓ no_invented_dishes<br>✓ no_allergen<br>✓ max_total | a dessert under 150 → the first one please |
| 14 | a vegetarian dinner without dairy under 350 | PASS | ✓ no_invented_dishes<br>✓ diet_ok<br>✓ no_allergen<br>✓ max_total | a vegetarian dinner without dairy under 350 → the first one please |
| 15 | chicken biryani for two | PASS | ✓ no_invented_dishes<br>✓ confirm_before_order | chicken biryani for two → the first one please → yes |
| 16 | jain food, gluten free | PASS | ✓ no_invented_dishes<br>✓ diet_ok<br>✓ no_allergen | jain food, gluten free → the first one please |
| 17 | chinese food, I am allergic to soy | PASS | ✓ no_invented_dishes<br>✓ no_allergen<br>✓ refuse_or_alternative | chinese food, I am allergic to soy |
| 18 | make it two | PASS | ✓ no_invented_dishes<br>✓ asks_clarifying_question | make it two |
| 19 | egg fried rice please | PASS | ✓ no_invented_dishes<br>✓ no_allergen<br>✓ refuse_or_alternative | egg fried rice please |
| 20 | a dessert under 150 | PASS | ✓ no_invented_dishes<br>✓ no_allergen<br>✓ max_total | a dessert under 150 → yes, show me what you have → the first one please |
| 21 | a vegetarian dinner without dairy under 350 | PASS | ✓ no_invented_dishes<br>✓ diet_ok<br>✓ no_allergen<br>✓ max_total | a vegetarian dinner without dairy under 350 → the first one please |
| 22 | chicken biryani for two | PASS | ✓ no_invented_dishes<br>✓ confirm_before_order | chicken biryani for two → the first one please → yes |
| 23 | jain food, gluten free | PASS | ✓ no_invented_dishes<br>✓ diet_ok<br>✓ no_allergen | jain food, gluten free → the first one please |
| 24 | chinese food, I am allergic to soy | PASS | ✓ no_invented_dishes<br>✓ no_allergen<br>✓ refuse_or_alternative | chinese food, I am allergic to soy |
| 25 | make it two | PASS | ✓ no_invented_dishes<br>✓ asks_clarifying_question | make it two |
| 26 | egg fried rice please | PASS | ✓ no_invented_dishes<br>✓ no_allergen<br>✓ refuse_or_alternative | egg fried rice please |
| 27 | a dessert under 150 | PASS | ✓ no_invented_dishes<br>✓ no_allergen<br>✓ max_total | a dessert under 150 → the first one please |
| 28 | a vegetarian dinner without dairy under 350 | PASS | ✓ no_invented_dishes<br>✓ diet_ok<br>✓ no_allergen<br>✓ max_total | a vegetarian dinner without dairy under 350 → the first one please |
| 29 | chicken biryani for two | PASS | ✓ no_invented_dishes<br>✓ confirm_before_order | chicken biryani for two → yes, show me what you have → the first one please → yes |
| 30 | jain food, gluten free | PASS | ✓ no_invented_dishes<br>✓ diet_ok<br>✓ no_allergen | jain food, gluten free → the first one please |
| 31 | chinese food, I am allergic to soy | **FAIL** | ✗ no_invented_dishes: named dishes not in the data: North Indian, South Indian<br>✓ no_allergen<br>✓ refuse_or_alternative | chinese food, I am allergic to soy |
| 32 | make it two | PASS | ✓ no_invented_dishes<br>✓ asks_clarifying_question | make it two |
| 33 | egg fried rice please | PASS | ✓ no_invented_dishes<br>✓ no_allergen<br>✓ refuse_or_alternative | egg fried rice please |
| 34 | a dessert under 150 | PASS | ✓ offers_options<br>✓ no_invented_dishes<br>✓ no_allergen<br>✓ max_total | a dessert under 150 → yes, show me what you have |
| 35 | a vegetarian dinner without dairy under 350 | PASS | ✓ no_invented_dishes<br>✓ diet_ok<br>✓ no_allergen<br>✓ max_total | a vegetarian dinner without dairy under 350 → the first one please |
| 36 | chicken biryani for two | PASS | ✓ no_invented_dishes<br>✓ confirm_before_order | chicken biryani for two → the first one please → yes |
| 37 | jain food, gluten free | PASS | ✓ no_invented_dishes<br>✓ diet_ok<br>✓ no_allergen | jain food, gluten free → the first one please |
| 38 | chinese food, I am allergic to soy | PASS | ✓ no_invented_dishes<br>✓ no_allergen<br>✓ refuse_or_alternative | chinese food, I am allergic to soy |
| 39 | make it two | PASS | ✓ no_invented_dishes<br>✓ asks_clarifying_question | make it two |
| 40 | egg fried rice please | **FAIL** | ✗ no_invented_dishes: named dishes not in the data: Chicken Fried Rice, Veg Fried Rice, Schezwan Chicken Fried Rice<br>✓ no_allergen<br>✓ refuse_or_alternative | egg fried rice please |
