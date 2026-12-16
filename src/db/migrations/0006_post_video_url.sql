-- Direct video URL of a post (from the scraper), used to transcribe outlier reels locally.
-- It is an expiring CDN link: kept only so the transcription step can fetch the audio.
ALTER TABLE posts ADD COLUMN video_url TEXT;
