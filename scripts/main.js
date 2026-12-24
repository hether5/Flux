// Flux 0.2.1 | Mindustry v8. All item transactions are performed by the host.
(function(){
var block=null, units={}, clock=0, open=null;
function key(b){return 'flux.'+b.pos();}
// Rhino can crash on quantified regular expressions in text callbacks.
function digits(value,maxLength){
    var t=String(value);
    if(!t.length || t.length>maxLength)return false;
    for(var i=0;i<t.length;i++){
        var code=t.charCodeAt(i);
        if(code<48 || code>57)return false;
    }
    return true;
}
function decode(raw){
    var p=String(raw).split(',');
    if(p.length!==6 && p.length!==7)return null;
    for(var i=0;i<p.length;i++){
        if(!digits(p[i],i<2?5:i===2?4:1))return null;
        if(i>=3 && i<=5 && +p[i]>1)return null;
    }
    if(p.length===7 && (+p[6]<1 || +p[6]>5))return null;
    if(+p[0]>=Vars.content.items().size || +p[1]>=Vars.content.items().size)return null;
    var a=Vars.content.item(+p[0]), z=Vars.content.item(+p[1]), n=+p[2];
    if(!a || !z || a===z || n<1 || n>1000)return null;
    return {a:a,z:z,n:n,src:+p[3],dst:+p[4],on:+p[5],mult:p.length===7?+p[6]:1};
}
function encode(c){return [c.a.id,c.z.id,c.n,c.src,c.dst,c.on,c.mult].join(',');}
function register(b){
    if(!b || b.block!==block)return;
    var k=key(b), old=units[k];
    if(old && old.b===b)return old;
    var c=decode(Vars.state.rules.tags.get(k)) || decode('0,1,1,0,0,0');
    return units[k]={b:b,c:c,credit:0,count:0,made:0,elapsed:0,rate:0,outRate:0,phase:0,want:0,paid:0,watts:0};
}
function path(s){
    var b=s.b,c=s.c,core=b.team.core();
    var from=c.src?core:b, to=c.dst?core:b;
    if(!from || !to)return null;
    var room=(c.dst?core.storageCapacity:to.getMaximumAccepted(c.z))-to.items.get(c.z);
    room=Math.floor(room/c.mult);
    // Shared local inventory releases one input slot per conversion.
    if(!c.dst && c.mult>1-c.src){
        room=Math.min(room,Math.floor((block.itemCapacity-b.items.total())/(c.mult-1+c.src)));
    }
    return {from:from,to:to,limit:Math.max(0,Math.min(room,from.items.get(c.a)))};
}
function demand(b){
    var s=units[key(b)];
    return s && s.b===b && b.enabled?s.want:0;
}
Events.on(ContentInitEvent,function(){
    block=Vars.content.block('flux-qforge');
    if(!block)return;
    for(var i=0;i<block.itemFilter.length;i++)block.itemFilter[i]=true;
    var prev=block.consPower;
    block.consPower=new ConsumePowerDynamic(1,demand);
    [block.consumers,block.nonOptionalConsumers,block.updateConsumers].forEach(function(list){
        for(var j=0;j<list.length;j++)if(list[j]===prev)list[j]=block.consPower;
    });
});
Events.on(WorldLoadEvent,function(){
    units={};clock=0;
    Groups.build.each(function(b){if(b.block===block)register(b);});
});
Events.on(BlockBuildEndEvent,function(e){
    if(!e.breaking && e.tile)register(e.tile.build);
});
Events.on(ConfigEvent,function(e){
    var b=e.tile;
    if(!b || b.block!==block || e.value==null || (e.player && e.player.team()!==b.team))return;
    var raw=String(e.value);
    if(raw.length>40)return;
    var c=decode(raw);
    if(!c)return;
    var s=register(b);
    s.c=c;s.credit=0;s.want=0;
    Vars.state.rules.tags.put(key(b),encode(c));
});
function step(s,dt){
    var b=s.b,c=s.c;
    if(!Vars.net.client() && !c.dst && b.items.has(c.z)){
        for(var j=0;j<16 && b.dump(c.z);j++){}
    }
    var p=path(s),active=c.on && b.enabled && p && p.limit>0;
    var paid=active && b.shouldConsumePower?s.want*Mathf.clamp(b.power.status)*dt:0;
    s.paid+=paid;
    if(active){
        s.credit=Math.min(p.limit,s.credit+paid/6);
        var amount=Math.floor(s.credit+0.000001);
        if(amount>0){
            if(!Vars.net.client()){
                p.from.items.remove(c.a,amount);
                p.to.items.add(c.z,amount*c.mult);
            }
            s.count+=amount;s.made+=amount*c.mult;
            s.credit=Math.max(0,s.credit-amount);
            s.phase=(s.phase+Math.min(20,amount*3))%360;
            p=path(s);
        }
    }
    s.want=active?Math.min(c.n,Math.max(0,p.limit-s.credit)*6/Math.max(0.001,dt)):0;
    s.elapsed+=dt;
    if(s.elapsed>=60){
        s.rate=Math.round(s.count*60/s.elapsed);s.outRate=Math.round(s.made*60/s.elapsed);s.watts=Math.round(s.paid*60/s.elapsed);
        s.elapsed=0;s.count=0;s.made=0;s.paid=0;
    }
}
Events.run(Trigger.update,function(){
    if(!block || !Vars.state.isGame() || Vars.state.isPaused())return;
    clock+=Time.delta;
    if(clock>=120){
        clock=0;Groups.build.each(function(b){if(b.block===block)register(b);});
    }
    for(var k in units){
        var s=units[k];
        if(!s.b.isValid() || s.b.block!==block){
            delete units[k];Vars.state.rules.tags.remove(k);continue;
        }
        step(s,Time.delta);
    }
});
function pick(c,field,refresh){
    var picker=new BaseDialog(field==='a'?'Входной ресурс':'Выходной ресурс');
    picker.cont.pane(function(t){
        var col=0;
        Vars.content.items().each(function(item){
            if(item.hidden || item===c[field==='a'?'z':'a'])return;
            t.button(new TextureRegionDrawable(item.uiIcon),32,function(){
                c[field]=item;picker.hide();refresh();
            }).size(54).pad(2);
            if(++col%5===0)t.row();
        });
    });
    picker.buttons.button('Назад',function(){picker.hide();}).size(180,48);picker.closeOnBack();picker.show();
}
function show(s){
    var b=s.b,c=decode(encode(s.c)),d=new BaseDialog('Квантовый преобразователь');
    var validSpeed=true,controls={slider:null,field:null,lock:false};open=d;
    d.hidden(function(){open=null;});
    function layout(){
        validSpeed=true;d.cont.clearChildren();
        d.cont.pane(function(t){
            function row(){t.row();}
            function route(label,f,r){
                t.add('[accent]'+label).left();row();
                t['table(arc.func.Cons)'](function(line){
                    line.button(c[f].localizedName,new TextureRegionDrawable(c[f].uiIcon),24,
                        function(){pick(c,f,layout);}).size(166,46);
                    line.button(c[r]?'Ядро':'Лента',function(){c[r]=1-c[r];layout();}).size(108,46).padLeft(4);
                });row();
            }
            route('ВХОД','a','src');route('ВЫХОД','z','dst');
            t.add('[accent]ВЫХОД ЗА 1 ПРЕДМЕТ').left().padTop(5);row();
            t['table(arc.func.Cons)'](function(line){
                [1,2,3,4,5].forEach(function(m){
                    line.button((c.mult===m?'[accent]':'')+'×'+m,function(){
                        c.mult=m;layout();
                    }).size(54,40).pad(1);
                });
            });row();
            t['table(arc.func.Cons)'](function(line){
                line.add('Разгон  ×').padRight(8);
                controls.slider=null;controls.lock=false;
                controls.field=line.field(String(c.n),function(str){
                    if(controls.lock)return;
                    validSpeed=digits(str,4) && +str>=1 && +str<=1000;
                    if(!validSpeed)return;
                    c.n=+str;
                    if(controls.slider){controls.lock=true;controls.slider.setValue(c.n);controls.lock=false;}
                }).width(96).get();
                line.button('⇄',function(){var tmp=c.a;c.a=c.z;c.z=tmp;layout();}).size(64,42).padLeft(10);
                line.row();
                controls.slider=line.slider(1,1000,1,c.n,function(n){
                    if(controls.lock)return;
                    validSpeed=true;controls.lock=true;c.n=Math.round(n);controls.field.setText(String(c.n));controls.lock=false;
                }).colspan(3).width(272).pad(6).get();
            }).padTop(6);row();
            t.label(function(){return !validSpeed?'[scarlet]Введите целое число от 1 до 1000':'[accent]×'+c.n+'[]   '+c.n*10+' → '+c.n*10*c.mult+' ед/с';});row();
            t.label(function(){return 'Энергия: '+s.watts+' / '+c.n*60+' ед/с';});row();
            t.label(function(){return 'Расход/выпуск:  −'+s.rate+'   +'+s.outRate+' ед/с';}).padTop(5);row();
            t.label(function(){
                var p=path(s);
                return !s.c.on?'[lightgray]Остановлен':!p?'[scarlet]Нет ядра':
                !p.from.items.has(s.c.a)?'[orange]Нет сырья':!p.limit?'[orange]Мало места на выходе':
                b.power.status<=0?'[orange]Нет питания':'[accent]В работе';
            }).pad(5);row();
            t.button(c.on?'[accent]Включён':'[lightgray]Выключен',function(){
                c.on=1-c.on;layout();
            }).size(278,42);
        });
    }
    layout();
    d.buttons.button('Отмена',function(){d.hide();}).size(130,52);
    d.buttons.button('[accent]Применить',function(){
        if(!validSpeed)return;
        if(b.isValid() && b.team===Vars.player.team())b.configure(encode(c));
        d.hide();
    }).size(148,52);
    d.closeOnBack();d.show();
}
Events.on(TapEvent,function(e){
    if(open || e.player!==Vars.player || !e.tile)return;
    var b=e.tile.build;
    if(b && b.block===block && b.team===Vars.player.team())show(register(b));
});
Events.run(Trigger.draw,function(){
    if(!Vars.player || !Vars.state.isGame())return;
    var z=Draw.z();
    Draw.z(Layer.blockOver+0.2);
    for(var k in units){
        var s=units[k],b=s.b;
        if(!b.isValid() || b.team!==Vars.player.team())continue;
        var x=b.x,y=b.y;
        Draw.color(s.c.z.color);
        Draw.alpha(s.want>0 && b.power.status>0?1:0.38);
        Fill.circle(x,y,2.25);
        Lines.stroke(0.65);
        for(var i=0;i<3;i++){
            Lines.arc(x,y,5.25,0.22,s.phase+120*i,48);
            Lines.arc(x,y,8.35,0.16,120*i-s.phase*0.7,64);
        }
        Draw.color(Color.white);Fill.circle(x,y,0.85);
    }
    Draw.reset();Draw.z(z);
});
})();