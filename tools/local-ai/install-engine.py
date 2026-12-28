import concurrent.futures,subprocess,hashlib,io,zipfile,pathlib
url=subprocess.check_output(['curl.exe','-fsS','-H','Accept: application/octet-stream','-o','NUL','-w','%{redirect_url}','https://api.github.com/repos/ggml-org/llama.cpp/releases/assets/904078533']).decode()
if not url.startswith('https://release-assets.githubusercontent.com/'):raise ValueError('unexpected download location')
def part(a):
    end=min(31021038,a+1000000)
    data=b''
    for _ in range(8):
        data+=subprocess.run(['curl.exe','-fsSL','--max-time','90','-r',f'{a+len(data)}-{end-1}',url],stdout=subprocess.PIPE).stdout
        if len(data)==end-a:break
    if len(data)!=end-a:raise ValueError(a)
    return data
with concurrent.futures.ThreadPoolExecutor(10) as pool:
    archive=b''.join(pool.map(part,range(0,31021038,1000000)))
if hashlib.sha256(archive).hexdigest()!='8f818781ad7e71cd4456761a57a8dde9b070dc4ec925d8aa76fc5ba84985452f':raise ValueError('checksum mismatch')
with zipfile.ZipFile(io.BytesIO(archive)) as z:
    z.extractall(pathlib.Path(__file__).parent/'engine')
