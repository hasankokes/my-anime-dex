-- Content cards are a premium feature: new cards target premium users unless audience is set,
-- and the existing poll is hidden from free users (the app filters on audience client-side).

ALTER TABLE public.content_cards ALTER COLUMN audience SET DEFAULT 'premium';

UPDATE public.content_cards SET audience = 'premium' WHERE type = 'poll' AND audience = 'all';
