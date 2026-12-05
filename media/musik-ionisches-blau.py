# Eigene Komposition "Ionisches Blau" – sommerliche Segel-Musik, komplett synthetisch erzeugt.
import numpy as np, wave
SR=44100; BPM=112; BEAT=60/BPM; DUR=78.0
N=int(SR*DUR); mix=np.zeros(N); rng=np.random.default_rng(7)
def f(m): return 440*2**((m-69)/12)
def add(sig,t,gain=1.0,pan=0):
    i=int(t*SR); 
    if i>=N: return
    n=min(len(sig),N-i); mix[i:i+n]+=sig[:n]*gain
def pluck(m,dur=1.2,bright=1.0):
    t=np.arange(int(SR*dur))/SR; s=np.zeros_like(t)
    for h in range(1,9):
        s+=np.sin(2*np.pi*f(m)*h*t+rng.random())*(0.6**(h-1))*np.exp(-t*(2.5+h*1.6*bright))
    att=np.minimum(1,t/0.004); return s*att
def mallet(m,dur=1.0):
    t=np.arange(int(SR*dur))/SR
    s=np.sin(2*np.pi*f(m)*t)*np.exp(-t*3.2)+0.35*np.sin(2*np.pi*f(m)*4*t)*np.exp(-t*12)
    return s*np.minimum(1,t/0.003)
def bass(m,dur):
    t=np.arange(int(SR*dur))/SR
    s=np.sin(2*np.pi*f(m)*t)+0.25*np.sin(2*np.pi*f(m)*2*t)
    env=np.minimum(1,t/0.01)*np.exp(-t*1.2)*np.minimum(1,(dur-t)/0.05)
    return s*env
def kick():
    t=np.arange(int(SR*0.25))/SR; fr=50+80*np.exp(-t*30)
    return np.sin(2*np.pi*np.cumsum(fr)/SR)*np.exp(-t*14)
def shaker():
    t=np.arange(int(SR*0.08))/SR; n=rng.standard_normal(len(t))
    n=np.diff(np.concatenate([[0],n]))  # hochpassig
    return n*np.exp(-t*60)
def waves(t0,t1,gain):
    n=int((t1-t0)*SR); w=rng.standard_normal(n)
    # Tiefpass grob per gleitendem Mittel, langsame Amplitudenwelle
    k=60; w=np.convolve(w,np.ones(k)/k,'same')
    t=np.arange(n)/SR; env=0.5+0.5*np.sin(2*np.pi*t/5.5-1.5)
    fade=np.minimum(1,np.minimum(t/1.5,(t1-t0-t)/2.0))
    add(w*env*fade*gain,t0)
# D-Dur: D A Bm G
CH=[[62,66,69,74],[57,61,64,69],[59,62,66,71],[55,59,62,67]]
ROOT=[38,45,47,43]
STRUM=[(0,1,'d'),(1,1,'d'),(1.5,.6,'u'),(2.5,.6,'u'),(3,.9,'d'),(3.5,.6,'u')]
INTRO=4.0  # Sekunden nur Wellen + leise Gitarre
bar=4*BEAT; start=INTRO; nbars=int((DUR-start-4)/bar)
mel=[ # (Takt im 4er-Zyklus, Beat, MIDI, Länge) – kleines Motiv
 (0,0,78,1),(0,1,81,1),(0,2,83,1.5),(0,3.5,81,.5),
 (1,0,81,1),(1,1,78,1),(1,2,76,2),
 (2,0,78,1),(2,1,74,1),(2,2,76,1),(2,3,78,1),
 (3,0,74,2),(3,2,71,1),(3,3,74,1)]
for b in range(nbars):
    t0=start+b*bar; c=b%4; sec=b//8   # Abschnitte à 8 Takte
    full = b>=2
    for beat,g,d in STRUM:
        notes=CH[c] if d=='d' else CH[c][::-1]
        for j,m in enumerate(notes):
            add(pluck(m,1.0,1.2 if d=='u' else 1.0),t0+beat*BEAT+j*0.012,0.09*g*(1 if full else 0.7))
    if full:
        add(bass(ROOT[c],bar*0.48),t0,0.22); add(bass(ROOT[c],bar*0.45),t0+2*BEAT,0.16)
        for k in range(4): add(kick(),t0+k*BEAT,0.28 if k%2==0 else 0.12)
        for k in range(8): add(shaker(),t0+k*BEAT/2,0.05 if k%2 else 0.03)
    if sec in (1,3) or (sec>=4 and b<nbars-2):
        for (cb,be,m,l) in mel:
            if cb==c: add(mallet(m,l*BEAT+0.6),t0+be*BEAT,0.16)
waves(0,INTRO+3,0.5); waves(DUR-8,DUR,0.45)
# Schlussakkord
add(sum(pluck(m,3.0) for m in CH[0]+[50,57]),start+nbars*bar,0.12)
# Master: sanft komprimieren, Fade
mix=np.tanh(mix*1.3)/np.tanh(1.3)
t=np.arange(N)/SR; mix*=np.minimum(1,np.minimum(t/0.8,(DUR-t)/3.0))
mix/=np.max(np.abs(mix))*1.12
# leichtes Stereo: verzögerter Hall-Anteil
d=int(0.023*SR); R=np.concatenate([np.zeros(d),mix[:-d]])*0.6+mix*0.4
st=np.stack([mix,R],1); st=(st*32767).astype(np.int16)
with wave.open('/tmp/music/ionisches-blau.wav','wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(st.tobytes())
print('ok', nbars, 'Takte')
