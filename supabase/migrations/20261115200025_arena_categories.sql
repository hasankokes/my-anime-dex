-- Arena categories, read by the app at runtime so categories can be added,
-- hidden, reordered or relabeled without an app release.
-- labels: { "<lang>": "<title>" } for en, tr, ja, ru, de, ar, es, pt, id, hi, fr, it, pl, vi, th
-- (missing languages fall back to "en"). icon: an Ionicons name (unknown names render as "trophy").
-- Contestants stay in public.arena_pools (arena_pools.category = arena_categories.id).
create table if not exists public.arena_categories (
  id text primary key,
  icon text not null default 'trophy',
  color text not null default '#FACC15' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  gradient_from text not null default '#FACC15' check (gradient_from ~ '^#[0-9A-Fa-f]{6}$'),
  gradient_to text not null default '#F59E0B' check (gradient_to ~ '^#[0-9A-Fa-f]{6}$'),
  labels jsonb not null default '{}'::jsonb check (jsonb_typeof(labels) = 'object' and labels ? 'en'),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.arena_categories enable row level security;

create policy "Anyone can read arena categories"
  on public.arena_categories for select
  using (true);

grant select on public.arena_categories to anon, authenticated;

insert into public.arena_categories (id, icon, color, gradient_from, gradient_to, labels, sort_order) values
  ('all_time_anime', 'trophy', '#FACC15', '#FACC15', '#F59E0B', '{"en":"ALL TIME BEST","tr":"TÜM ZAMANLAR","ja":"歴代名作","ru":"ВСЕ ВРЕМЕНА","de":"ALLE ZEITEN","ar":"كل الأوقات","es":"TODOS LOS TIEMPOS","pt":"TODOS OS TEMPOS","id":"SEPANJANG MASA","hi":"हर समय","fr":"LES MEILLEURS","it":"I MIGLIORI DI SEMPRE","pl":"NAJLEPSZE W HISTORII","vi":"HAY NHẤT MỌI THỜI","th":"ดีที่สุดตลอดกาล"}'::jsonb, 10),
  ('best_opening', 'musical-notes', '#14B8A6', '#14B8A6', '#0F766E', '{"en":"BEST OPENING","tr":"EN İYİ OPENING","ja":"最高のOP","ru":"ЛУЧШИЙ ОПЕНИНГ","de":"BESTES OPENING","ar":"أفضل شارة بداية","es":"MEJOR OPENING","pt":"MELHOR ABERTURA","id":"OPENING TERBAIK","hi":"सर्वश्रेष्ठ ओपनिंग","fr":"MEILLEUR OPENING","it":"MIGLIOR OPENING","pl":"NAJLEPSZY OPENING","vi":"OPENING HAY NHẤT","th":"OP ที่ดีที่สุด"}'::jsonb, 20),
  ('best_villain', 'eye', '#B91C1C', '#B91C1C', '#450A0A', '{"en":"BEST VILLAIN","tr":"EN İYİ KÖTÜ KARAKTER","ja":"最高の悪役","ru":"ЛУЧШИЙ ЗЛОДЕЙ","de":"BESTER BÖSEWICHT","ar":"أفضل شرير","es":"MEJOR VILLANO","pt":"MELHOR VILÃO","id":"PENJAHAT TERBAIK","hi":"सर्वश्रेष्ठ खलनायक","fr":"MEILLEUR MÉCHANT","it":"MIGLIOR CATTIVO","pl":"NAJLEPSZY ZŁOCZYŃCA","vi":"PHẢN DIỆN ĐỈNH NHẤT","th":"ตัวร้ายที่ดีที่สุด"}'::jsonb, 30),
  ('strongest_character', 'barbell', '#EAB308', '#EAB308', '#A16207', '{"en":"STRONGEST CHARACTER","tr":"EN GÜÇLÜ KARAKTER","ja":"最強キャラ","ru":"САМЫЙ СИЛЬНЫЙ","de":"STÄRKSTER CHARAKTER","ar":"أقوى شخصية","es":"PERSONAJE MÁS FUERTE","pt":"PERSONAGEM MAIS FORTE","id":"KARAKTER TERKUAT","hi":"सबसे ताकतवर किरदार","fr":"PERSO LE PLUS FORT","it":"PERSONAGGIO PIÙ FORTE","pl":"NAJSILNIEJSZA POSTAĆ","vi":"NHÂN VẬT MẠNH NHẤT","th":"ตัวละครที่เก่งที่สุด"}'::jsonb, 40),
  ('saddest_anime', 'water', '#0EA5E9', '#0EA5E9', '#0369A1', '{"en":"MADE ME CRY","tr":"EN ÇOK AĞLATAN","ja":"号泣アニメ","ru":"ДО СЛЁЗ","de":"ZUM WEINEN","ar":"الأكثر إبكاءً","es":"ME HIZO LLORAR","pt":"ME FEZ CHORAR","id":"BIKIN NANGIS","hi":"रुला देने वाले","fr":"J''AI PLEURÉ","it":"STRAPPALACRIME","pl":"WYCISKACZE ŁEZ","vi":"LẤY NƯỚC MẮT","th":"ดูแล้วน้ำตาไหล"}'::jsonb, 50),
  ('hidden_gems', 'diamond', '#22D3EE', '#22D3EE', '#0891B2', '{"en":"HIDDEN GEMS","tr":"GİZLİ CEVHERLER","ja":"隠れた名作","ru":"СКРЫТЫЕ ЖЕМЧУЖИНЫ","de":"GEHEIMTIPPS","ar":"جواهر مخفية","es":"JOYAS OCULTAS","pt":"JOIAS ESCONDIDAS","id":"PERMATA TERSEMBUNYI","hi":"छुपे रत्न","fr":"PÉPITES","it":"PERLE NASCOSTE","pl":"UKRYTE PEREŁKI","vi":"VIÊN NGỌC ẨN","th":"เพชรในตม"}'::jsonb, 60),
  ('cutest_mascot', 'paw', '#FB923C', '#FB923C', '#EA580C', '{"en":"CUTEST MASCOT","tr":"EN TATLI MASKOT","ja":"最かわマスコット","ru":"МИЛЕЙШИЙ МАСКОТ","de":"SÜSSESTES MASKOTTCHEN","ar":"أظرف تميمة","es":"MASCOTA MÁS TIERNA","pt":"MASCOTE MAIS FOFO","id":"MASKOT TERIMUT","hi":"सबसे प्यारा मैस्कॉट","fr":"MASCOTTE MIGNONNE","it":"MASCOTTE PIÙ CARINA","pl":"NAJSŁODSZA MASKOTKA","vi":"LINH VẬT CUTE NHẤT","th":"มาสคอตน่ารักสุด"}'::jsonb, 70),
  ('sports_anime', 'football', '#84CC16', '#84CC16', '#4D7C0F', '{"en":"SPORTS","tr":"SPOR","ja":"スポーツ","ru":"СПОРТ","de":"SPORT","ar":"رياضة","es":"DEPORTES","pt":"ESPORTES","id":"OLAHRAGA","hi":"खेल","fr":"SPORT","it":"SPORT","pl":"SPORT","vi":"THỂ THAO","th":"กีฬา"}'::jsonb, 80),
  ('movie_anime', 'film', '#8B5CF6', '#8B5CF6', '#6D28D9', '{"en":"BEST MOVIES","tr":"EN İYİ FİLMLER","ja":"劇場版映画","ru":"ЛУЧШИЕ ФИЛЬМЫ","de":"BESTE FILME","ar":"أفضل الأفلام","es":"MEJORES PELÍCULAS","pt":"MELHORES FILMES","id":"FILM TERBAIK","hi":"सर्वश्रेष्ठ फिल्में","fr":"MEILLEURS FILMS","it":"MIGLIORI FILM","pl":"NAJLEPSZE FILMY","vi":"MOVIE HAY NHẤT","th":"มูฟวี่ที่ดีที่สุด"}'::jsonb, 90),
  ('shounen_anime', 'flame', '#EF4444', '#EF4444', '#B91C1C', '{"en":"SHOUNEN","tr":"SHOUNEN","ja":"少年","ru":"СЁНЭН","de":"SHOUNEN","ar":"شونين","es":"SHOUNEN","pt":"SHOUNEN","id":"SHOUNEN","hi":"शोनेन","fr":"SHOUNEN","it":"SHOUNEN","pl":"SHOUNEN","vi":"SHOUNEN","th":"โชเน็น"}'::jsonb, 100),
  ('action_anime', 'flash', '#F97316', '#F97316', '#C2410C', '{"en":"ACTION & FIGHTS","tr":"AKSİYON & DÖVÜŞ","ja":"アクション・バトル","ru":"ЭКШЕН И БИТВЫ","de":"ACTION & KÄMPFE","ar":"أكشن وقتال","es":"ACCIÓN Y PELEAS","pt":"AÇÃO E LUTAS","id":"AKSI & PERTARUNGAN","hi":"एक्शन और लड़ाई","fr":"ACTION & COMBATS","it":"AZIONE E LOTTE","pl":"AKCJA I WALKI","vi":"HÀNH ĐỘNG & ĐÁNH NHAU","th":"แอ็กชันและการต่อสู้"}'::jsonb, 110),
  ('isekai', 'planet', '#10B981', '#10B981', '#047857', '{"en":"ISEKAI","tr":"ISEKAI","ja":"異世界","ru":"ИСЭКАЙ","de":"ISEKAI","ar":"إيسيكاي","es":"ISEKAI","pt":"ISEKAI","id":"ISEKAI","hi":"इसेकाई","fr":"ISEKAI","it":"ISEKAI","pl":"ISEKAI","vi":"ISEKAI","th":"อิเซไค"}'::jsonb, 120),
  ('romance', 'heart', '#EC4899', '#EC4899', '#BE185D', '{"en":"ROMANCE","tr":"ROMANTİZM","ja":"恋愛","ru":"РОМАНТИКА","de":"ROMANTIK","ar":"رومانسية","es":"ROMANCE","pt":"ROMANCE","id":"ROMANSA","hi":"रोमांस","fr":"ROMANCE","it":"ROMANTICI","pl":"ROMANS","vi":"LÃNG MẠN","th":"โรแมนซ์"}'::jsonb, 130),
  ('comedy_anime', 'happy', '#F59E0B', '#F59E0B', '#B45309', '{"en":"COMEDY","tr":"KOMEDİ","ja":"コメディ","ru":"КОМЕДИЯ","de":"KOMÖDIE","ar":"كوميديا","es":"COMEDIA","pt":"COMÉDIA","id":"KOMEDI","hi":"कॉमेडी","fr":"COMÉDIE","it":"COMMEDIA","pl":"KOMEDIA","vi":"HÀI HƯỚC","th":"คอมเมดี้"}'::jsonb, 140),
  ('horror_anime', 'skull', '#6366F1', '#6366F1', '#4338CA', '{"en":"HORROR & THRILLER","tr":"KORKU & GERİLİM","ja":"ホラー・サスペンス","ru":"ХОРРОР И ТРИЛЛЕР","de":"HORROR & THRILLER","ar":"رعب وإثارة","es":"TERROR Y SUSPENSO","pt":"TERROR E SUSPENSE","id":"HOROR & TEGANG","hi":"हॉरर और थ्रिलर","fr":"HORREUR & THRILLER","it":"HORROR E THRILLER","pl":"HORROR I THRILLER","vi":"KINH DỊ & GAY CẤN","th":"สยองและระทึกขวัญ"}'::jsonb, 150),
  ('drama_anime', 'rainy', '#06B6D4', '#06B6D4', '#0E7490', '{"en":"DRAMA & TEARS","tr":"DRAM & DUYGUSAL","ja":"感動・ドラマ","ru":"ДРАМА","de":"DRAMA & EMOTION","ar":"دراما وعواطف","es":"DRAMA","pt":"DRAMA","id":"DRAMA","hi":"ड्रामा","fr":"DRAME & LARMES","it":"DRAMMA E LACRIME","pl":"DRAMAT I ŁZY","vi":"DRAMA & NƯỚC MẮT","th":"ดราม่าเรียกน้ำตา"}'::jsonb, 160),
  ('seinen_anime', 'moon', '#A855F7', '#A855F7', '#7E22CE', '{"en":"SEINEN & DARK","tr":"SEINEN & KARANLIK","ja":"青年・ダーク","ru":"СЭЙНЭН И ДАРК","de":"SEINEN & DARK","ar":"سينين","es":"SEINEN Y OSCURO","pt":"SEINEN E DARK","id":"SEINEN & GELAP","hi":"सीनेन","fr":"SEINEN & DARK","it":"SEINEN E DARK","pl":"SEINEN I MROK","vi":"SEINEN & U TỐI","th":"เซย์เน็นสายดาร์ก"}'::jsonb, 170),
  ('worst_sequels', 'thumbs-down', '#DC2626', '#DC2626', '#991B1B', '{"en":"WORST SEQUELS","tr":"EN KÖTÜ DEVAM SEZONLARI","ja":"最悪の続編","ru":"ХУДШИЕ СИКВЕЛЫ","de":"SCHLECHTESTE FORTSETZUNGEN","ar":"أسوأ التكملات","es":"PEORES SECUELAS","pt":"PIORES SEQUÊNCIAS","id":"SEKUEL TERBURUK","hi":"सबसे खराब सीक्वल","fr":"PIRES SUITES","it":"SEQUEL PEGGIORI","pl":"NAJGORSZE SEQUELE","vi":"PHẦN TIẾP TỆ NHẤT","th":"ภาคต่อที่แย่สุด"}'::jsonb, 180),
  ('waifu', 'rose', '#F43F5E', '#F43F5E', '#BE123C', '{"en":"BEST WAIFU","tr":"EN İYİ WAIFU","ja":"ワイフ","ru":"ВАЙФУ","de":"WAIFU","ar":"وايفو","es":"WAIFU","pt":"WAIFU","id":"WAIFU","hi":"वाइफू","fr":"MEILLEURE WAIFU","it":"MIGLIOR WAIFU","pl":"NAJLEPSZA WAIFU","vi":"WAIFU ĐỈNH NHẤT","th":"เวฟุที่ดีที่สุด"}'::jsonb, 190),
  ('husbando', 'sparkles', '#3B82F6', '#3B82F6', '#1D4ED8', '{"en":"BEST HUSBANDO","tr":"EN İYİ HUSBANDO","ja":"夫","ru":"ХАСБАНДО","de":"HUSBANDO","ar":"هوسباندو","es":"HUSBANDO","pt":"HUSBANDO","id":"HUSBANDO","hi":"हस्बैंडो","fr":"MEILLEUR HUSBANDO","it":"MIGLIOR HUSBANDO","pl":"NAJLEPSZY HUSBANDO","vi":"HUSBANDO ĐỈNH NHẤT","th":"ฮัสบันโดที่ดีที่สุด"}'::jsonb, 200)
on conflict (id) do nothing;
