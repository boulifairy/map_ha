/**
 * 通用小工具函数（时间格式化、编码转换等），被 index.js 与各页面直接调用。
 * 这些是全局函数，不放在对象里，因为老代码到处直接写 formatSeconds / getDatetime。
 */

/** 秒数转「1h2m3s」这种可读文本（回家路线的时间显示用） */
function formatSeconds(value) { 
    var theTime = parseInt(value);// 秒
    var theTime1 = 0;// 分
    var theTime2 = 0;// 小时
    if(theTime > 60) {
        theTime1 = parseInt(theTime/60);
        theTime = parseInt(theTime%60);
        if(theTime1 > 60) {
            theTime2 = parseInt(theTime1/60);
            theTime1 = parseInt(theTime1%60);
        }
    }
    var result = "" + parseInt(theTime)+"s";
    if(theTime1 > 0) {
        result = "" + parseInt(theTime1)+"m"+result;
    }
    if(theTime2 > 0) {
        result = "" + parseInt(theTime2)+"h"+result;
    }
    return result;
}

/** 把 反斜杠u4e2d 这种转义串还原成中文（老版 HA 的 friendly_name 会返回这种格式） */
function unicode2hanzi(data) {
    if(data == '') {
        return '';
    }
    
    data = data.split("\\u");
    var str ='';
    for(var i=0;i<data.length;i++) {
        str += String.fromCharCode(parseInt(data[i],16).toString(10));
    }
    return str;
}

/**
 * 
 * 获取当前时间
 */
/** 补零：个位数前面加 0 */
function p(s) {
    return s < 10 ? '0' + s: s;
}

//yyyy-mm-dd hh24:mi:ss
/** 今天，格式 yyyy-mm-dd */
function getCurrentDate(){
	var myDate = new Date();
	
	//获取当前年
	var year=myDate.getFullYear();
	//获取当前月
	var month=myDate.getMonth()+1;
	//获取当前日
	var date=myDate.getDate(); 
	var h=myDate.getHours();       //获取当前小时数(0-23)
	var m=myDate.getMinutes();     //获取当前分钟数(0-59)
	var s=myDate.getSeconds();  

	//var now=year+'-'+p(month)+"-"+p(date)+" "+p(h)+':'+p(m)+":"+p(s);
	var now=year+'-'+p(month)+"-"+p(date);
	return now;
}

//yyyy-mm-dd hh24:mi:ss
/** 任意时间 → yyyy-mm-dd hh24:mi:ss（轨迹点的记录时间用这个格式） */
function getDatetime(d){
	try
	{
		var myDate = new Date(d);
		//获取当前年
		var year=myDate.getFullYear();
		//获取当前月
		var month=myDate.getMonth()+1;
		//获取当前日
		var date=myDate.getDate(); 
		var h=myDate.getHours();       //获取当前小时数(0-23)
		var m=myDate.getMinutes();     //获取当前分钟数(0-59)
		var s=myDate.getSeconds();  

		//var now=year+'-'+p(month)+"-"+p(date)+" "+p(h)+':'+p(m)+":"+p(s);
		var now=year+'-'+p(month)+"-"+p(date)+" "+p(h)+':'+p(m)+":"+p(s);
		return now;
	}
	catch(e)
	{
		return;
	}
}

//yyyy-mm-ddThh24:mi:ss
/** 任意时间 → yyyy-mm-ddThh24:mi:ss，给 /api/history/period 的 URL 用（必须这种 ISO 格式） */
function getStandardDatetime(d){
	try
	{
		var myDate = new Date(d);
		//获取当前年
		var year=myDate.getFullYear();
		//获取当前月
		var month=myDate.getMonth()+1;
		//获取当前日
		var date=myDate.getDate(); 
		var h=myDate.getHours();       //获取当前小时数(0-23)
		var m=myDate.getMinutes();     //获取当前分钟数(0-59)
		var s=myDate.getSeconds();  

		//var now=year+'-'+p(month)+"-"+p(date)+" "+p(h)+':'+p(m)+":"+p(s);
		var now=year+'-'+p(month)+"-"+p(date)+"T"+p(h)+':'+p(m)+":"+p(s);
		return now;
	}
	catch(e)
	{
		return;
	}
}