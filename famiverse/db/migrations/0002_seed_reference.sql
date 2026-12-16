-- FAMIVERSE — Migration 0002 : données de référence et bibliothèque de départ
-- Valeurs issues du cahier des charges. Ce sont des suggestions modifiables par le parent.
-- Traductions arabes : proposition, à relire par la famille.

-- Tranches d'âge -------------------------------------------------------
INSERT INTO age_band(code, min_age, max_age, sort, name) VALUES
 ('little_explorer',     3,  5, 1, '{"fr":"Petit explorateur","ar":"المستكشف الصغير"}'),
 ('young_adventurer',    6,  8, 2, '{"fr":"Jeune aventurier","ar":"المغامر الصغير"}'),
 ('confirmed_explorer',  9, 11, 3, '{"fr":"Explorateur confirmé","ar":"المستكشف المتمرّس"}'),
 ('great_strategist',   12, 14, 4, '{"fr":"Grand stratège","ar":"الاستراتيجي الكبير"}'),
 ('young_adult',        15, 17, 5, '{"fr":"Jeune adulte","ar":"الشاب البالغ"}');

-- Niveaux (seuils cumulatifs) -------------------------------------------
INSERT INTO level(number, name, xp_threshold) VALUES
 (1,  '{"fr":"Explorateur","ar":"مستكشف"}',              0),
 (2,  '{"fr":"Aventurier","ar":"مغامر"}',                 100),
 (3,  '{"fr":"Bâtisseur","ar":"بنّاء"}',                  250),
 (4,  '{"fr":"Inventeur","ar":"مخترع"}',                  450),
 (5,  '{"fr":"Gardien","ar":"حارس"}',                     700),
 (6,  '{"fr":"Champion","ar":"بطل"}',                     1000),
 (7,  '{"fr":"Héros","ar":"بطل خارق"}',                   1400),
 (8,  '{"fr":"Maître","ar":"معلّم"}',                     1900),
 (9,  '{"fr":"Légende","ar":"أسطورة"}',                   2500),
 (10, '{"fr":"Étoile FAMIVERSE","ar":"نجمة FAMIVERSE"}',  3200);

-- Catégories de missions -----------------------------------------------
INSERT INTO category(family_id, scope, code, name, icon, sort) VALUES
 (NULL,'mission','tidying',   '{"fr":"Rangement","ar":"الترتيب"}',               'box',      1),
 (NULL,'mission','hygiene',   '{"fr":"Hygiène et autonomie","ar":"النظافة والاستقلالية"}','sparkles', 2),
 (NULL,'mission','school',    '{"fr":"École et apprentissage","ar":"المدرسة والتعلّم"}', 'book',     3),
 (NULL,'mission','household', '{"fr":"Tâches de la maison","ar":"أعمال المنزل"}',  'home',     4),
 (NULL,'mission','kindness',  '{"fr":"Attitude et bienveillance","ar":"السلوك واللطف"}','heart', 5);

-- Catégories de récompenses --------------------------------------------
INSERT INTO category(family_id, scope, code, name, icon, sort) VALUES
 (NULL,'reward','screens',    '{"fr":"Écrans et divertissement","ar":"الشاشات والترفيه"}','tv',      1),
 (NULL,'reward','treats',     '{"fr":"Gourmandises","ar":"الحلويات والأطايب"}',          'cake',    2),
 (NULL,'reward','privileges', '{"fr":"Privilèges","ar":"امتيازات"}',                     'crown',   3),
 (NULL,'reward','outings',    '{"fr":"Sorties","ar":"نزهات"}',                           'map',     4),
 (NULL,'reward','items',      '{"fr":"Matériel","ar":"أغراض"}',                          'gift',    5);

-- Bibliothèque de missions ----------------------------------------------
-- 3–5 ans
INSERT INTO mission_template(family_id, category_id, title, coins, xp, suggested_min_age, suggested_max_age, tags) VALUES
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='tidying'),  '{"fr":"Ranger ses jouets","ar":"ترتيب ألعابه"}',                          10,15,3,5,'["rangement"]'),
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='tidying'),  '{"fr":"Faire son lit","ar":"ترتيب سريره"}',                              10,15,3,5,'["rangement"]'),
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='hygiene'),  '{"fr":"Se brosser les dents","ar":"تنظيف أسنانه"}',                     5,10,3,5,'[]'),
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='tidying'),  '{"fr":"Ranger ses chaussures","ar":"ترتيب حذائه"}',                      5,10,3,5,'["rangement"]'),
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='tidying'),  '{"fr":"Mettre ses vêtements au linge sale","ar":"وضع ملابسه في سلة الغسيل"}', 5,10,3,5,'["rangement"]'),
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='household'),'{"fr":"Poser les couverts","ar":"وضع أدوات المائدة"}',                  5,10,3,5,'[]');
-- 6–9 ans
INSERT INTO mission_template(family_id, category_id, title, coins, xp, suggested_min_age, suggested_max_age, tags) VALUES
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='school'),   '{"fr":"Faire ses devoirs","ar":"إنجاز واجباته المدرسية"}',            20,30,6,9,'["educatif"]'),
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='school'),   '{"fr":"Préparer son cartable","ar":"تحضير محفظته"}',                  10,15,6,9,'["rangement"]'),
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='household'),'{"fr":"Nourrir un animal","ar":"إطعام حيوان أليف"}',                  10,15,6,9,'[]'),
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='household'),'{"fr":"Mettre ou débarrasser la table","ar":"تحضير المائدة أو رفعها"}', 15,20,6,9,'[]'),
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='tidying'),  '{"fr":"Accrocher son manteau","ar":"تعليق معطفه"}',                     5,10,6,9,'["rangement"]'),
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='hygiene'),  '{"fr":"Se laver et s''habiller seul","ar":"الاغتسال وارتداء ملابسه وحده"}',10,15,6,9,'[]');
-- 10 ans et plus
INSERT INTO mission_template(family_id, category_id, title, coins, xp, suggested_min_age, suggested_max_age, tags) VALUES
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='household'),'{"fr":"Sortir et trier les poubelles","ar":"إخراج القمامة وفرزها"}',  15,25,10,NULL,'[]'),
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='household'),'{"fr":"Arroser les plantes","ar":"سقي النباتات"}',                   10,15,10,NULL,'[]'),
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='household'),'{"fr":"Vider le lave-vaisselle","ar":"إفراغ غسالة الأطباق"}',          20,30,10,NULL,'[]'),
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='tidying'),  '{"fr":"Passer l''aspirateur dans sa chambre","ar":"تنظيف غرفته بالمكنسة الكهربائية"}',25,35,10,NULL,'["rangement"]'),
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='household'),'{"fr":"Plier le linge","ar":"طيّ الغسيل"}',                         20,30,10,NULL,'[]'),
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='household'),'{"fr":"Aider à préparer le repas","ar":"المساعدة في تحضير الطعام"}',  20,25,10,NULL,'[]');
-- Attitude et bienveillance (tous âges)
INSERT INTO mission_template(family_id, category_id, title, coins, xp, suggested_min_age, suggested_max_age, tags) VALUES
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='kindness'), '{"fr":"Lire pendant 15 minutes","ar":"القراءة لمدة 15 دقيقة"}',        15,25,NULL,NULL,'["educatif"]'),
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='kindness'), '{"fr":"Aider spontanément son frère ou sa sœur","ar":"مساعدة أخيه أو أخته تلقائيًا"}',15,20,NULL,NULL,'["entraide"]'),
 (NULL,(SELECT id FROM category WHERE scope='mission' AND code='kindness'), '{"fr":"Ne pas utiliser les écrans avant d''avoir terminé ses tâches","ar":"عدم استعمال الشاشات قبل إنهاء مهامه"}',25,40,NULL,NULL,'[]');

-- Catalogue de récompenses ---------------------------------------------
INSERT INTO reward(family_id, category_id, title, cost_coins) VALUES
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='screens'),   '{"fr":"30 minutes d''écran","ar":"30 دقيقة أمام الشاشة"}',              30),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='screens'),   '{"fr":"1 heure de console le week-end","ar":"ساعة ألعاب فيديو في عطلة نهاية الأسبوع"}',50),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='screens'),   '{"fr":"Choisir un film","ar":"اختيار فيلم"}',                          25),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='screens'),   '{"fr":"Popcorn au cinéma","ar":"فشار في السينما"}',                    80),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='treats'),    '{"fr":"Choisir un repas","ar":"اختيار وجبة"}',                         40),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='treats'),    '{"fr":"Glace ou crêpe","ar":"مثلجات أو كريب"}',                        60),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='treats'),    '{"fr":"Pizza ou burger maison","ar":"بيتزا أو برغر منزلي"}',            70),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='treats'),    '{"fr":"Préparer un gâteau avec un parent","ar":"تحضير كعكة مع أحد الوالدين"}',35),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='privileges'),'{"fr":"Se coucher 30 minutes plus tard","ar":"النوم متأخرًا 30 دقيقة"}',50),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='privileges'),'{"fr":"Inviter un ami pour une soirée","ar":"دعوة صديق لقضاء أمسية"}',  100),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='privileges'),'{"fr":"Joker pour éviter une tâche","ar":"بطاقة إعفاء من مهمة"}',      120),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='privileges'),'{"fr":"Choisir la musique dans la voiture","ar":"اختيار الموسيقى في السيارة"}',15),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='outings'),   '{"fr":"Parc indoor","ar":"حديقة ألعاب داخلية"}',                       150),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='outings'),   '{"fr":"Piscine, accrobranche ou pique-nique","ar":"مسبح أو مغامرة بين الأشجار أو نزهة"}',120),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='outings'),   '{"fr":"Sortie vélo ou promenade individuelle","ar":"جولة بالدراجة أو نزهة خاصة"}',70),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='outings'),   '{"fr":"Zoo ou aquarium","ar":"حديقة حيوانات أو أحياء مائية"}',          200),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='items'),     '{"fr":"Cartes Pokémon","ar":"بطاقات بوكيمون"}',                        90),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='items'),     '{"fr":"Livre, BD ou manga","ar":"كتاب أو قصة مصورة أو مانغا"}',          80),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='items'),     '{"fr":"Coloriage et crayons","ar":"دفتر تلوين وأقلام"}',                50),
 (NULL,(SELECT id FROM category WHERE scope='reward' AND code='items'),     '{"fr":"Jouet ou figurine","ar":"لعبة أو مجسّم"}',                      150);

-- Badges initiaux -------------------------------------------------------
-- rule NULL + manual_allowed=1 : attribution manuelle par le parent.
INSERT INTO badge(family_id, code, category, name, description, rule, manual_allowed, sort) VALUES
 (NULL,'first_mission',   'regularity','{"fr":"Première mission","ar":"المهمة الأولى"}',          '{"fr":"Première mission accomplie","ar":"أول مهمة منجزة"}',                 '{"type":"validated_count","min":1}',0,1),
 (NULL,'streak_3',        'regularity','{"fr":"3 jours de suite","ar":"3 أيام متتالية"}',          '{"fr":"3 jours de régularité","ar":"3 أيام من المواظبة"}',                  '{"type":"streak_days","min":3}',0,2),
 (NULL,'streak_7',        'regularity','{"fr":"7 jours de suite","ar":"7 أيام متتالية"}',          '{"fr":"7 jours de régularité","ar":"7 أيام من المواظبة"}',                  '{"type":"streak_days","min":7}',0,3),
 (NULL,'streak_30',       'regularity','{"fr":"30 jours de suite","ar":"30 يومًا متتاليًا"}',      '{"fr":"30 jours de régularité","ar":"30 يومًا من المواظبة"}',               '{"type":"streak_days","min":30}',0,4),
 (NULL,'missions_10',     'missions',  '{"fr":"10 missions","ar":"10 مهام"}',                       '{"fr":"10 missions accomplies","ar":"10 مهام منجزة"}',                      '{"type":"validated_count","min":10}',0,10),
 (NULL,'missions_25',     'missions',  '{"fr":"25 missions","ar":"25 مهمة"}',                       '{"fr":"25 missions accomplies","ar":"25 مهمة منجزة"}',                      '{"type":"validated_count","min":25}',0,11),
 (NULL,'missions_100',    'missions',  '{"fr":"100 missions","ar":"100 مهمة"}',                     '{"fr":"100 missions accomplies","ar":"100 مهمة منجزة"}',                    '{"type":"validated_count","min":100}',0,12),
 (NULL,'tidying_20',      'missions',  '{"fr":"Roi du rangement","ar":"ملك الترتيب"}',             '{"fr":"20 missions de rangement","ar":"20 مهمة ترتيب"}',                    '{"type":"validated_count","min":20,"tag":"rangement"}',0,13),
 (NULL,'educational_20',  'missions',  '{"fr":"Esprit curieux","ar":"عقل فضولي"}',                 '{"fr":"20 missions éducatives","ar":"20 مهمة تعليمية"}',                     '{"type":"validated_count","min":20,"tag":"educatif"}',0,14),
 (NULL,'no_reminder_10',  'autonomy',  '{"fr":"Sans rappel","ar":"بدون تذكير"}',                   '{"fr":"10 missions réalisées sans rappel","ar":"10 مهام منجزة دون تذكير"}',  '{"type":"validated_count","min":10,"no_reminder":true}',0,20),
 (NULL,'on_time_20',      'autonomy',  '{"fr":"Toujours à l''heure","ar":"دائمًا في الموعد"}',     '{"fr":"20 missions réalisées à l''heure","ar":"20 مهمة منجزة في وقتها"}',     '{"type":"validated_count","min":20,"on_time":true}',0,21),
 (NULL,'no_delay_30',     'autonomy',  '{"fr":"Zéro retard","ar":"صفر تأخير"}',                    '{"fr":"30 missions réalisées sans retard","ar":"30 مهمة منجزة دون تأخير"}',  '{"type":"validated_count","min":30,"on_time":true}',0,22),
 (NULL,'helper_5',        'family',    '{"fr":"Cœur généreux","ar":"قلب كريم"}',                   '{"fr":"5 aides spontanées","ar":"5 مساعدات تلقائية"}',                       '{"type":"validated_count","min":5,"tag":"entraide"}',1,30),
 (NULL,'collective_10',   'family',    '{"fr":"Esprit d''équipe","ar":"روح الفريق"}',              '{"fr":"10 missions collectives","ar":"10 مهام جماعية"}',                     NULL,1,31),
 (NULL,'family_projects_5','family',   '{"fr":"Bâtisseur de famille","ar":"بانٍ للعائلة"}',        '{"fr":"5 projets familiaux","ar":"5 مشاريع عائلية"}',                        NULL,1,32),
 (NULL,'first_coin',      'savings',   '{"fr":"Première pièce","ar":"القطعة الأولى"}',             '{"fr":"Première pièce gagnée","ar":"أول قطعة نقدية مكتسبة"}',               '{"type":"coins_earned_total","min":1}',0,40),
 (NULL,'saved_100',       'savings',   '{"fr":"Petit épargnant","ar":"المدّخر الصغير"}',           '{"fr":"100 pièces économisées","ar":"100 قطعة مدّخرة"}',                     '{"type":"coins_balance","min":100}',0,41),
 (NULL,'earned_500',      'savings',   '{"fr":"Trésor magique","ar":"الكنز السحري"}',              '{"fr":"500 pièces cumulées gagnées","ar":"500 قطعة مكتسبة إجمالًا"}',        '{"type":"coins_earned_total","min":500}',0,42),
 (NULL,'birthday',        'special',   '{"fr":"Anniversaire","ar":"عيد الميلاد"}',                 '{"fr":"Joyeux anniversaire !","ar":"عيد ميلاد سعيد!"}',                      '{"type":"birthday"}',1,50),
 (NULL,'year_end',        'special',   '{"fr":"Défi de fin d''année","ar":"تحدي نهاية السنة"}',    '{"fr":"Défi de fin d''année relevé","ar":"تم رفع تحدي نهاية السنة"}',       NULL,1,51),
 (NULL,'royal',           'special',   '{"fr":"Badge royal","ar":"الوسام الملكي"}',                '{"fr":"Attribué par un parent","ar":"يمنحه أحد الوالدين"}',                 NULL,1,52);

-- Documents modèles simples ---------------------------------------------
INSERT INTO document(family_id, kind, is_template, title, content) VALUES
 (NULL,'list','1','{"fr":"Liste de courses","ar":"قائمة المشتريات"}','{"items":[]}'),
 (NULL,'list','1','{"fr":"Valise de vacances","ar":"حقيبة العطلة"}','{"items":[]}'),
 (NULL,'certificate','1','{"fr":"Certificat de réussite","ar":"شهادة نجاح"}','{"fields":["child","reason","date","signature"]}'),
 (NULL,'certificate','1','{"fr":"Diplôme du héros de la semaine","ar":"شهادة بطل الأسبوع"}','{"fields":["child","week","signature"]}');

-- Tâches automatiques fixes V1 -----------------------------------------
-- L'impression automatique est désactivée par défaut tant que le parent n'a pas saisi
-- le calendrier scolaire et les jours fériés (aucune date inventée).
INSERT INTO scheduled_job(code, enabled, config) VALUES
 ('auto_print', 0, '{"time":"16:15","weekdays":[1,2,3,4,5],"skip_school_holidays":true,"skip_public_holidays":true,"only_children_with_missions":true}'),
 ('backup', 1, '{"time":"03:30","keep_versions":14}'),
 ('occurrence_generation', 1, '{"time":"00:05","days_ahead":14}'),
 ('badge_check', 1, '{"time":"00:15"}');
