-- 0018 : catalogue de la boutique fourni par Papa (fichier « FAMIVERSE_boutique_recompenses.xlsx », 9 déc. 2026).
-- 41 récompenses, toutes MASQUÉES au départ (« Activée par défaut : Non ») : le parent choisit celles qui apparaissent.
-- Ajoutées au catalogue de base (pour une future famille) et à chaque famille existante. Rien n'est supprimé ni modifié.

-- 3 nouvelles catégories de récompenses (les 4 autres catégories du fichier correspondent à des catégories existantes)
INSERT INTO category(family_id, scope, code, name, icon, sort) VALUES
 (NULL,'reward','creativity','{"fr":"Créativité","ar":"الإبداع"}','palette',6),
 (NULL,'reward','toys','{"fr":"Jeux et jouets","ar":"ألعاب ودمى"}','toy',7),
 (NULL,'reward','big_gifts','{"fr":"Grands cadeaux","ar":"هدايا كبيرة"}','star',8);

CREATE TEMP TABLE shop_import (ref TEXT, cat TEXT, title TEXT, description TEXT, cost INTEGER);
INSERT INTO shop_import(ref, cat, title, description, cost) VALUES
 ('R001', 'treats', '{"fr": "Choisir le dessert du soir", "ar": "اختيار تحلية المساء"}', '{"fr": "Choisir parmi les desserts disponibles", "ar": "الاختيار من بين التحليات المتوفرة"}', 40),
 ('R002', 'privileges', '{"fr": "Choisir la musique du trajet", "ar": "اختيار موسيقى الرحلة"}', '{"fr": "Playlist adaptée", "ar": "قائمة موسيقى مناسبة"}', 50),
 ('R003', 'privileges', '{"fr": "15 minutes de jeu supplémentaire", "ar": "15 دقيقة إضافية للعب"}', '{"fr": "Dans les limites horaires familiales · Âge conseillé : 6–17 ans", "ar": "في حدود الأوقات المتفق عليها في العائلة · العمر المناسب: 6–17 سنة"}', 60),
 ('R004', 'privileges', '{"fr": "30 minutes de jeu supplémentaire", "ar": "30 دقيقة إضافية للعب"}', '{"fr": "Sur un créneau autorisé · Âge conseillé : 6–17 ans", "ar": "في وقت مسموح به · العمر المناسب: 6–17 سنة"}', 100),
 ('R005', 'screens', '{"fr": "Choisir un film familial", "ar": "اختيار فيلم عائلي"}', '{"fr": "Dans le catalogue autorisé", "ar": "من بين الأفلام المسموح بها"}', 100),
 ('R006', 'treats', '{"fr": "Soirée crêpes ou gaufres", "ar": "سهرة الفطائر أو الوافل"}', '{"fr": "Choisir la recette", "ar": "اختيار الوصفة"}', 120),
 ('R007', 'screens', '{"fr": "Choisir un jeu vidéo pour une session", "ar": "اختيار لعبة لجلسة لعب"}', '{"fr": "Jeu et durée validés · Âge conseillé : selon l''âge", "ar": "اللعبة والمدة يوافق عليهما الوالدان · العمر المناسب: حسب العمر"}', 120),
 ('R008', 'creativity', '{"fr": "Carnet créatif", "ar": "دفتر للإبداع"}', '{"fr": "Choisir le modèle", "ar": "اختيار النموذج"}', 140),
 ('R009', 'treats', '{"fr": "Préparer une pizza maison", "ar": "تحضير بيتزا منزلية"}', '{"fr": "Avec l''aide d''un parent", "ar": "بمساعدة أحد الوالدين"}', 150),
 ('R010', 'treats', '{"fr": "Soirée cinéma à la maison", "ar": "سهرة سينمائية في المنزل"}', '{"fr": "Film dans la sélection familiale", "ar": "فيلم من اختيارات العائلة"}', 150),
 ('R011', 'screens', '{"fr": "30 minutes numériques bonus", "ar": "30 دقيقة رقمية إضافية"}', '{"fr": "Dans les limites familiales · Âge conseillé : selon l''âge", "ar": "في حدود قواعد العائلة · العمر المناسب: حسب العمر"}', 150),
 ('R012', 'creativity', '{"fr": "Kit de pâte à modeler", "ar": "عدة الصلصال"}', '{"fr": "Supervision si nécessaire · Âge conseillé : 3–11 ans", "ar": "تحت المراقبة عند الحاجة · العمر المناسب: 3–11 سنة"}', 160),
 ('R013', 'treats', '{"fr": "Choisir le menu du dîner", "ar": "اختيار قائمة العشاء"}', '{"fr": "Menu validé par les parents", "ar": "قائمة يوافق عليها الوالدان"}', 180),
 ('R014', 'privileges', '{"fr": "Choisir l''activité du week-end", "ar": "اختيار نشاط نهاية الأسبوع"}', '{"fr": "Parmi les activités possibles", "ar": "من بين الأنشطة الممكنة"}', 180),
 ('R015', 'creativity', '{"fr": "Petit kit de dessin", "ar": "عدة صغيرة للرسم"}', '{"fr": "Crayons, feutres ou carnet · Âge conseillé : 3–17 ans", "ar": "أقلام ملونة أو أقلام لبدية أو دفتر · العمر المناسب: 3–17 سنة"}', 180),
 ('R016', 'toys', '{"fr": "Petite voiture miniature", "ar": "سيارة صغيرة"}', '{"fr": "Modèle au choix · Âge conseillé : 3–11 ans", "ar": "النموذج حسب الاختيار · العمر المناسب: 3–11 سنة"}', 180),
 ('R017', 'outings', '{"fr": "Sortie au parc", "ar": "نزهة إلى الحديقة"}', '{"fr": "Transport et disponibilité à prévoir", "ar": "يجب ترتيب التنقل والوقت"}', 180),
 ('R018', 'privileges', '{"fr": "Activité individuelle avec un parent", "ar": "نشاط فردي مع أحد الوالدين"}', '{"fr": "Moment privilégié parent-enfant", "ar": "لحظة خاصة بين الوالد والطفل"}', 200),
 ('R019', 'treats', '{"fr": "Pique-nique en famille", "ar": "نزهة عائلية"}', '{"fr": "Lieu choisi avec les parents", "ar": "المكان يُختار مع الوالدين"}', 220),
 ('R020', 'privileges', '{"fr": "Veillée spéciale le week-end", "ar": "سهرة خاصة في عطلة نهاية الأسبوع"}', '{"fr": "Heure convenue avec les parents", "ar": "الساعة يُتفق عليها مع الوالدين"}', 220),
 ('R021', 'privileges', '{"fr": "Inviter un ami à jouer", "ar": "دعوة صديق للعب"}', '{"fr": "Avec accord des parents · Âge conseillé : selon l''âge", "ar": "بموافقة الوالدين · العمر المناسب: حسب العمر"}', 250),
 ('R022', 'creativity', '{"fr": "Bande dessinée au choix", "ar": "قصة مصورة من الاختيار"}', '{"fr": "Titre validé par les parents", "ar": "العنوان يوافق عليه الوالدان"}', 250),
 ('R023', 'toys', '{"fr": "Petite figurine", "ar": "مجسم صغير"}', '{"fr": "Modèle dans le budget · Âge conseillé : 3–14 ans", "ar": "نموذج في حدود الميزانية · العمر المناسب: 3–14 سنة"}', 250),
 ('R024', 'creativity', '{"fr": "Livre au choix", "ar": "كتاب من الاختيار"}', '{"fr": "Livre adapté aux intérêts", "ar": "كتاب يناسب اهتماماته"}', 300),
 ('R025', 'toys', '{"fr": "Petit jeu de construction", "ar": "لعبة تركيب صغيرة"}', '{"fr": "Modèle adapté à l''âge · Âge conseillé : 3–14 ans", "ar": "نموذج يناسب العمر · العمر المناسب: 3–14 سنة"}', 300),
 ('R026', 'outings', '{"fr": "Sortie à la plage", "ar": "نزهة إلى الشاطئ"}', '{"fr": "Selon météo", "ar": "حسب حالة الطقس"}', 300),
 ('R027', 'creativity', '{"fr": "Jeu éducatif", "ar": "لعبة تعليمية"}', '{"fr": "Selon âge et intérêt", "ar": "حسب العمر والاهتمام"}', 350),
 ('R028', 'outings', '{"fr": "Séance de bowling", "ar": "حصة بولينغ"}', '{"fr": "Tarif réel à vérifier · Âge conseillé : selon l''âge", "ar": "يجب التحقق من السعر الحقيقي · العمر المناسب: حسب العمر"}', 350),
 ('R029', 'toys', '{"fr": "Accessoire sportif", "ar": "لوازم رياضية"}', '{"fr": "Selon le sport pratiqué", "ar": "حسب الرياضة الممارسة"}', 400),
 ('R030', 'outings', '{"fr": "Patinage ou activité similaire", "ar": "التزلج أو نشاط مشابه"}', '{"fr": "Selon disponibilité · Âge conseillé : selon l''âge", "ar": "حسب التوفر · العمر المناسب: حسب العمر"}', 400),
 ('R031', 'creativity', '{"fr": "Kit scientifique pour enfant", "ar": "عدة تجارب علمية للأطفال"}', '{"fr": "Expériences supervisées · Âge conseillé : 6–17 ans", "ar": "تجارب تحت المراقبة · العمر المناسب: 6–17 سنة"}', 450),
 ('R032', 'toys', '{"fr": "Jeu de société", "ar": "لعبة جماعية"}', '{"fr": "À partager en famille", "ar": "للمشاركة مع العائلة"}', 450),
 ('R033', 'outings', '{"fr": "Visite d''un espace de jeux", "ar": "زيارة فضاء للألعاب"}', '{"fr": "Entrée selon lieu et tarif · Âge conseillé : selon l''âge", "ar": "الدخول حسب المكان والسعر · العمر المناسب: حسب العمر"}', 450),
 ('R034', 'creativity', '{"fr": "Matériel pour un nouveau loisir", "ar": "لوازم لهواية جديدة"}', '{"fr": "À définir avec les parents", "ar": "يُحدَّد مع الوالدين"}', 500),
 ('R035', 'outings', '{"fr": "Sortie au cinéma", "ar": "الخروج إلى السينما"}', '{"fr": "Film choisi avec les parents · Âge conseillé : selon l''âge", "ar": "فيلم يُختار مع الوالدين · العمر المناسب: حسب العمر"}', 500),
 ('R036', 'toys', '{"fr": "Jouet surprise", "ar": "لعبة مفاجأة"}', '{"fr": "Surprise choisie par les parents", "ar": "مفاجأة يختارها الوالدان"}', 600),
 ('R037', 'outings', '{"fr": "Activité spéciale en famille", "ar": "نشاط عائلي مميز"}', '{"fr": "Budget défini avant activation", "ar": "الميزانية تُحدَّد قبل التفعيل"}', 600),
 ('R038', 'outings', '{"fr": "Journée surprise", "ar": "يوم مفاجأة"}', '{"fr": "Destination décidée par les parents", "ar": "الوجهة يقررها الوالدان"}', 900),
 ('R039', 'big_gifts', '{"fr": "Grand jeu ou coffret créatif", "ar": "لعبة كبيرة أو صندوق إبداعي"}', '{"fr": "Selon les intérêts", "ar": "حسب الاهتمامات"}', 1000),
 ('R040', 'big_gifts', '{"fr": "Sortie exceptionnelle", "ar": "خرجة استثنائية"}', '{"fr": "Budget et date validés", "ar": "الميزانية والتاريخ يوافق عليهما الوالدان"}', 1400),
 ('R041', 'big_gifts', '{"fr": "Cadeau spécial au choix", "ar": "هدية خاصة من الاختيار"}', '{"fr": "Dans un budget fixé", "ar": "في حدود ميزانية محددة"}', 1800);

INSERT INTO reward(family_id, category_id, title, description, cost_coins, active)
SELECT NULL, (SELECT id FROM category WHERE family_id IS NULL AND scope = 'reward' AND code = s.cat), s.title, s.description, s.cost, 0
FROM shop_import s ORDER BY s.ref;

INSERT INTO reward(family_id, category_id, title, description, cost_coins, active)
SELECT f.id, (SELECT id FROM category WHERE family_id IS NULL AND scope = 'reward' AND code = s.cat), s.title, s.description, s.cost, 0
FROM family f CROSS JOIN shop_import s
WHERE NOT EXISTS (SELECT 1 FROM reward x WHERE x.family_id = f.id AND json_extract(x.title, '$.fr') = json_extract(s.title, '$.fr'))
ORDER BY f.id, s.ref;

DROP TABLE shop_import;
