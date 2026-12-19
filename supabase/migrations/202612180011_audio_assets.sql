-- Allow approved, private audio assets to be used as background music.
update storage.buckets
set public = false,
    file_size_limit = 1073741824,
    allowed_mime_types = array['image/png','image/jpeg','image/webp','video/mp4','audio/mpeg','audio/wav','audio/x-wav']
where id = 'aivanta-creative-assets';
