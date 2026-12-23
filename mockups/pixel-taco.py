from PIL import Image,ImageDraw
import numpy as np
C={'k':'#14140F','s':'#F7C873','S':'#E9A94F','h':'#F2A93B','H':'#D9822B','g':'#4CA64C','r':'#D6293A','w':'#FFFFFF','p':'#E8875F','m':'#D6293A','o':None}
def raster(polys,W,H,k):
    SS=16;L=np.full((H,W),'.',dtype='<U1')
    for ch,pts in polys:
        im=Image.new('L',(W*SS,H*SS));ImageDraw.Draw(im).polygon([(x*k*SS,y*k*SS) for x,y in pts],fill=1)
        c=np.array(im).reshape(H,SS,W,SS).mean((1,3))>.5;L[c]=ch
    return L
def line(L,pts,ch,k,only=None):
    H,W=L.shape
    im=Image.new('L',(W,H));ImageDraw.Draw(im).line([(int(x*k),int(y*k)) for x,y in pts],fill=1);m=np.array(im)>0
    if only is not None:m&=np.isin(L,only)
    L[m]=ch
def outline(L):
    f=L!='.';p=np.pad(f,1);o=f&~(p[:-2,1:-1]&p[2:,1:-1]&p[1:-1,:-2]&p[1:-1,2:]);L[o]='k'
shell=[(16,55),(62.5,41),(62,33),(59,25),(54,18),(48,14.5),(41,13.5),(35,15.5),(29,21),(23,30),(19,41)]
fill=[(8.5,53),(8,43),(11,36),(18,27),(36,14),(42,14),(30,28),(17,55.5),(11,55.5)]
brim=[(0,35),(1,31),(9,23),(20,14.5),(32,7),(43,3),(50,1.5),(54.5,4),(55,10),(54,15.500),(47,13),(39,13),(30,18),(20,27),(11,36.5),(7,40),(2,38.5)]
crown=[(11,20),(10,12),(11,5),(15,1),(20,0),(27,2.5),(32,8),(20,15)]
def put(L,x,y,rows):
    for j,r in enumerate(rows):
        for i,c in enumerate(r):
            if c!=' ':L[y+j,x+i]=c
def big():
    k=41/63;W,H=42,37
    L=raster([('h',crown),('g',fill)],W,H,k)
    outline(L)
    B=raster([('h',brim)],W,H,k);outline(B)
    # filling: tomato and lettuce wedges
    for y,x in np.argwhere(L=='g'):
        if (x+2*y)//6%2==0:L[y,x]='r'
    # hat band
    line(L,[(12.5,18),(31,6.500)],'r',k,['h']);line(L,[(12,16),(30,4.500)],'g',k,['h'])
    # brim zigzag
    m=B!='.';L[m]=B[m]
    pts=[(5,34),(10,28.5),(15.5,24),(21.5,19.5),(27.5,15.5),(33.5,12),(39.500,9),(45.500,7.500),(51,7)]
    for i,(x,y) in enumerate(pts):
        c='r' if i%2==0 else 'g';X,Y=int(x*k),int(y*k)
        for dx,dy in((0,0),(1,0),(0,1),(1,-1),(-1,0)):
            if B[min(H-1,Y+dy),X+dx]=='h':L[Y+dy,X+dx]=c
    S=raster([('s',shell)],W,H,k);
    outline(S);m=S!='.';L[m]=S[m]
    # shading on the shell's bottom edge
    for x in range(W):
        ys=np.where(S[:,x]=='s')[0]
        if len(ys):L[ys[-1],x]='S'
    put(L,21,16,[" k ","kwk","kkk","kkk"," k "]);put(L,30,15,[" k ","kwk","kkk","kkk"," k "])
    put(L,26,22,["kkkkk","kmmmk"," kkk "]);put(L,18,23,[" pp","ppp"," p "][:2]);put(L,34,21,["pp ","ppp"])
    return holes(L)
def holes(L):
    from scipy.ndimage import label
    n,c=label(np.pad(L=='.',1,constant_values=True));L[((n>0)&(n!=n[0,0]))[1:-1,1:-1]]='k';return L
def small():
    k=21.5/63;W,H=22,20
    L=raster([('h',crown),('g',fill)],W,H,k);outline(L)
    for y,x in np.argwhere(L=='g'):
        if y//2%2==0:L[y,x]='r'
    for y,x in np.argwhere(L=='h'):
        if x+2*y>=13 and y>2:L[y,x]='r'
    B=raster([('h',brim)],W,H,k);outline(B);m=B!='.';L[m]=B[m]
    c=[p for p in np.argwhere(B=='h')];c.sort(key=lambda p:p[1])
    for i,(y,x) in enumerate(c):
        if x%3==1:L[y,x]='r' if x//3%2 else 'g'
    S=raster([('s',shell)],W,H,k);outline(S);m=S!='.';L[m]=S[m]
    put(L,11,8,["kk","kk","kk"]);L[8,12]='w';put(L,16,7,["kk","kk","kk"]);L[7,17]='w'
    put(L,13,11,["kkk"]);L[12,14]='m';put(L,9,12,["pp"]);put(L,18,11,["pp"])
    return holes(L)
def ink():
    L=big().copy();o=L.copy();o[~np.isin(L,['k'])]='.'
    o[np.isin(L,['r'])]='k';return o
def img(L,scale=1,inv=False):
    rows=[''.join(r) for r in L];W=max(map(len,rows));im=Image.new('RGBA',(W,len(rows)))
    for y,r in enumerate(rows):
        for x,c in enumerate(r):
            if c!='.':im.putpixel((x,y),tuple(int(C[c][i:i+2],16) for i in(1,3,5))+(255,))
    return im.resize((W*scale,len(rows)*scale),0)
if __name__=='__main__':
    o=Image.new('RGB',(1500,900),'#F4F3EF')
    a=img(big(),16);o.paste(a,(10,10),a);b=img(small(),30);o.paste(b,(720,10),b)
    a=img(big(),3);o.paste(a,(10,700),a);b=img(small(),6);o.paste(b,(200,700),b)
    c=img(ink(),6);o.paste(c,(460,700),c);o.save('/home/claude/w/pt.png')
