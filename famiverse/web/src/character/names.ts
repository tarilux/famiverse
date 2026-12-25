/** Noms arabes des pièces du personnage. Les noms français sont dans le catalogue du moteur (engine.ts). */
const NON = 'بدون';
export const AR: Record<string, Record<string, string>> = {
  style: { relief: 'مجسّم', bd: 'رسوم متحركة', papier: 'ورق مقصوص' },
  size: { petit: 'قصير', moyen: 'متوسط', grand: 'طويل' },
  build: { fin: 'نحيف', moyen: 'متوسط', costaud: 'قوي', rond: 'ممتلئ' },
  pose: { neutre: 'هادئ', coucou: 'تحية', hanches: 'فخور', joie: 'مرح' },
  face: { rond: 'دائري', ovale: 'بيضوي', carre: 'مربع', long: 'طويل', coeur: 'قلب', joufflu: 'خدود ممتلئة' },
  eyes: { rond: 'دائرية', amande: 'لوزية', grand: 'كبيرة', etire: 'ممدودة', doux: 'ناعمة', malin: 'ذكية', rieur: 'ضاحكة', clin: 'غمزة' },
  eyeSize: { s: 'صغيرة', m: 'متوسطة', l: 'كبيرة', xl: 'كبيرة جدًا' },
  lashes: { non: 'بدون رموش', oui: 'مع رموش' },
  brows: { arc: 'مقوّسة', droit: 'مستقيمة', epais: 'كثيفة', fin: 'رفيعة', malin: 'حازمة', doux: 'ناعمة', leve: 'مندهشة' },
  nose: { bouton: 'زرّ', rond: 'دائري', pointu: 'مدبّب', large: 'عريض', long: 'طويل', point: 'صغير جدًا' },
  mouth: { sourire: 'ابتسامة', dents: 'ابتسامة كبيرة', rire: 'ضحكة', petit: 'صغير', coin: 'ابتسامة جانبية', calme: 'هادئ', langue: 'لسان خارج', trou: 'سنّ ناقصة', oh: 'أوه!' },
  cheeks: { non: 'طبيعية', roses: 'وردية', fossettes: 'غمازات', deux: 'وردية مع غمازات' },
  freckles: { non: NON, peu: 'قليل', beaucoup: 'كثير' },
  hair: {
    court: 'كلاسيكي', meche: 'خصلة', houppe: 'مرفوع', pics: 'شائك', fondu: 'متدرّج قصير', rase: 'قصير جدًا', bol: 'قصّة دائرية', crete: 'عُرف', carre: 'كاريه', long: 'طويل', frange: 'طويل مع غرّة',
    onde: 'كاريه متموّج', ondelong: 'طويل متموّج', boucles: 'تجاعيد قصيرة', boucleslong: 'تجاعيد طويلة', afro: 'أفرو', afrocourt: 'مجعّد قصير', pompons: 'كرتان',
    queue: 'ذيل حصان', couettes: 'ذيلان', chignon: 'كعكة', macarons: 'كعكتان', tresses: 'ضفيرتان', tresse: 'ضفيرة جانبية', nattes: 'ضفائر رفيعة', locks: 'لوكس', chauve: 'بدون شعر',
  },
  hairFx: { non: 'لون واحد', degrade: 'تدرّج', meches: 'خصل ملوّنة' },
  hairAcc: { non: NON, noeud: 'عقدة', barrettes: 'مشابك', bandeau: 'طوق', fleur: 'زهرة', etoile: 'نجمة', couronnefleurs: 'تاج أزهار' },
  top: { tshirt: 'تيشيرت', debardeur: 'قميص بلا أكمام', polo: 'بولو', chemise: 'قميص', sweat: 'سترة بقلنسوة', pull: 'كنزة', veste: 'سترة', blouson: 'جاكيت', robe: 'فستان', robelongue: 'فستان طويل', salopette: 'سالوبيت', djellaba: 'جلابة', caftan: 'قفطان', heros: 'زيّ بطل', etoilee: 'زيّ النجوم' },
  pattern: { uni: 'سادة', rayures: 'خطوط', pois: 'نقاط', carreaux: 'مربعات', etoiles: 'نجوم', coeurs: 'قلوب', zigzag: 'متعرّج', bicolore: 'لونان' },
  motif: { non: NON, etoile: 'نجمة', eclair: 'برق', coeur: 'قلب', fusee: 'صاروخ', lune: 'قمر', f: 'حرف F' },
  bottom: { pantalon: 'سروال', jean: 'جينز', jogging: 'سروال رياضي', short: 'شورت', bermuda: 'برمودا', jupe: 'تنورة', jupelongue: 'تنورة طويلة', legging: 'ليغينغ' },
  shoes: { baskets: 'حذاء رياضي', montantes: 'حذاء عالٍ', ballerines: 'باليرينا', bottines: 'حذاء نصفي', sandales: 'صندل', babouches: 'بلغة', bottes: 'جزمة' },
  hat: { non: NON, casquette: 'قبعة رياضية', envers: 'قبعة مقلوبة', bonnet: 'طاقية', bob: 'بوب', paille: 'قبعة قش', foulard: 'حجاب', casque: 'سماعات', chat: 'أذنا قطة', fete: 'قبعة حفلة', couronne: 'تاج', sorcier: 'قبعة ساحر', pompon: 'طاقية شتوية' },
  glasses: { non: NON, rondes: 'دائرية', carrees: 'مربعة', ovales: 'بيضوية', soleil: 'شمسية', coeurs: 'قلوب', etoiles: 'نجوم', masque: 'قناع بطل' },
  neck: { non: NON, echarpe: 'وشاح', collier: 'قلادة', perles: 'عقد لؤلؤ', papillon: 'ربطة فراشة', medaille: 'ميدالية', cape: 'عباءة بطل' },
  ear: { non: NON, perle: 'لؤلؤ', anneau: 'حلقات', etoile: 'نجوم' },
  bag: { non: NON, dos: 'حقيبة ظهر', bandouliere: 'حقيبة كتف', ailes: 'جناحا فراشة' },
  hand: { non: NON, montre: 'ساعة', bracelet: 'أساور', ballon: 'بالون', ballonfoot: 'كرة قدم', livre: 'كتاب', baguette: 'عصا سحرية', lanterne: 'فانوس' },
  bg: { violet: 'بنفسجي', turquoise: 'فيروزي', or: 'ذهبي', rose: 'وردي', ciel: 'سماوي', nuit: 'ليلة النجوم', prairie: 'مرج' },
};
/** Groupes de coiffures. */
export const AR_GROUPS: Record<string, string> = { 'Courts': 'قصير', 'Raides': 'أملس', 'Ondulés': 'متموّج', 'Bouclés et frisés': 'مجعّد', 'Attachés': 'مربوط', 'Tresses': 'ضفائر' };
