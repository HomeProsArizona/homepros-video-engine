"""Upload files into a folder of the HomePros Videos shared drive.
usage: drive_upload.py <folder name> <file> [<file> ...]
Creates the folder if missing; replaces a file with the same name. Needs GDRIVE_SA_JSON and DRIVE_ID."""
import json, os, sys
from google.oauth2 import service_account
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload

drive_id = os.environ["DRIVE_ID"]
creds = service_account.Credentials.from_service_account_info(
    json.loads(os.environ["GDRIVE_SA_JSON"]), scopes=["https://www.googleapis.com/auth/drive"])
svc = build("drive", "v3", credentials=creds, cache_discovery=False)
common = dict(supportsAllDrives=True)
listing = dict(corpora="drive", driveId=drive_id, includeItemsFromAllDrives=True, supportsAllDrives=True)

def find(name, parent, folder=False):
    q = f"name = '{name}' and '{parent}' in parents and trashed = false"
    q += " and mimeType " + ("=" if folder else "!=") + " 'application/vnd.google-apps.folder'"
    return svc.files().list(q=q, fields="files(id)", **listing).execute()["files"]

folder_name, files = sys.argv[1], sys.argv[2:]
hit = find(folder_name, drive_id, folder=True)
folder = hit[0]["id"] if hit else svc.files().create(
    body={"name": folder_name, "mimeType": "application/vnd.google-apps.folder", "parents": [drive_id]},
    fields="id", **common).execute()["id"]
for path in files:
    name = os.path.basename(path)
    mime = "text/csv" if name.endswith(".csv") else "video/mp4"
    media = MediaFileUpload(path, mimetype=mime, resumable=True)
    old = find(name, folder)
    if old:
        svc.files().update(fileId=old[0]["id"], media_body=media, **common).execute(); act = "REPLACED"
    else:
        svc.files().create(body={"name": name, "parents": [folder]}, media_body=media, fields="id", **common).execute(); act = "UPLOADED"
    print(f"{act} {folder_name}/{name} {os.path.getsize(path)//1024}KB", flush=True)
print(f"FOLDER https://drive.google.com/drive/folders/{folder}")
